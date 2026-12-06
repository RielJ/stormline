import type { DefaultProps, LayerContext, UpdateParameters } from "@deck.gl/core";
import { BitmapLayer, type BitmapLayerProps } from "@deck.gl/layers";

import { crossFade } from "@/features/heatmap/risk-zones";

type Texture = ReturnType<LayerContext["device"]["createTexture"]>;

/** Linear filtering keeps the zones' soft edges and contours smooth when zoomed in. */
const SMOOTH = { minFilter: "linear", magFilter: "linear" } as const;

/**
 * The two hours of a cross-fade and how far it has gone. The hook below mixes them in
 * premultiplied alpha, so a zone that is the same in both hours stays exactly as it is.
 */
const riskZonesMix = {
  name: "riskZonesMix",
  fs: `\
layout(std140) uniform riskZonesMixUniforms {
  float t;
} riskZonesMix;
uniform sampler2D riskZonesBase;
uniform sampler2D riskZonesNext;
`,
  uniformTypes: { t: "f32" },
} as const;

const MIX_HOOK = `\
vec4 base = texture(riskZonesBase, geometry.uv);
vec4 next = texture(riskZonesNext, geometry.uv);
vec4 mixed = mix(vec4(base.rgb * base.a, base.a), vec4(next.rgb * next.a, next.a), riskZonesMix.t);
color = mixed.a > 0.0 ? vec4(mixed.rgb / mixed.a, mixed.a * layer.opacity) : vec4(0.0);
`;

type RiskZonesLayerProps = BitmapLayerProps & {
  /** Every painted hour's image, by hour; unpainted hours are undefined. */
  images: readonly (ImageData | undefined)[];
  /** The fractional Slider hour. */
  hour: number;
};

type State = { model?: unknown; textures?: Map<ImageData, Texture> };

/**
 * The risk zones as one BitmapLayer that blends the Slider's hour into the next in its
 * fragment shader. Two layers drawn at (1 − t) and t over each other cannot do it: alpha
 * blending composes them to a − a²·t(1 − t), so every zone dimmed half way through each
 * hour and came back, a pulse per playback hour. Each hour's image is uploaded once, the
 * first time it is drawn; moving the Slider only changes which two textures are bound and t.
 */
export class RiskZonesLayer extends BitmapLayer<RiskZonesLayerProps> {
  static override layerName = "RiskZonesLayer";
  static override defaultProps: DefaultProps<RiskZonesLayerProps> = {
    ...BitmapLayer.defaultProps,
    images: { type: "object", value: [], compare: true },
    hour: 0,
  };

  declare state: BitmapLayer["state"] & State;

  override getShaders() {
    const shaders = super.getShaders();
    return {
      ...shaders,
      modules: [...shaders.modules, riskZonesMix],
      inject: { ...shaders.inject, "fs:DECKGL_FILTER_COLOR": MIX_HOOK },
    };
  }

  override updateState(params: UpdateParameters<this>) {
    super.updateState(params);
    const textures = this.state.textures;
    if (!textures || params.props.images === params.oldProps.images) return;
    // Drop the textures of images no longer in the list (a new Heatmap).
    const kept = new Set(params.props.images);
    for (const [image, texture] of textures) {
      if (kept.has(image)) continue;
      texture.destroy();
      textures.delete(image);
    }
  }

  override finalizeState(context: Parameters<BitmapLayer["finalizeState"]>[0]) {
    for (const texture of this.state.textures?.values() ?? []) texture.destroy();
    this.state.textures?.clear();
    super.finalizeState(context);
  }

  private textureOf(image: ImageData): Texture {
    let textures = this.state.textures;
    if (!textures) {
      textures = new Map();
      this.state.textures = textures;
    }
    let texture = textures.get(image);
    if (!texture) {
      texture = this.context.device.createTexture({
        data: image,
        width: image.width,
        height: image.height,
        sampler: SMOOTH,
      });
      textures.set(image, texture);
    }
    return texture;
  }

  override draw() {
    const { model, coordinateConversion, bounds } = this.state;
    const { images, hour, desaturate, transparentColor, tintColor } = this.props;
    const { base, over, t } = crossFade(hour, Math.max(0, images.length - 1));
    const baseImage = images[base];
    if (!model || !baseImage) return;
    const nextImage = images[over];
    const baseTexture = this.textureOf(baseImage);
    const nextTexture = nextImage ? this.textureOf(nextImage) : baseTexture;
    model.shaderInputs.setProps({
      bitmap: {
        bitmapTexture: baseTexture,
        bounds,
        coordinateConversion,
        desaturate,
        tintColor: Array.from(tintColor.slice(0, 3), (x) => x / 255),
        transparentColor: Array.from(transparentColor, (x) => x / 255),
      },
      riskZonesMix: {
        t: nextImage ? t : 0,
        riskZonesBase: baseTexture,
        riskZonesNext: nextTexture,
      },
    });
    model.draw(this.context.renderPass);
  }
}
