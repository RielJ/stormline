"""Request middleware for the deployed app."""

from collections.abc import Awaitable, Callable
from typing import Any

from asgiref.sync import iscoroutinefunction, markcoroutinefunction
from django.conf import settings
from django.http import HttpRequest


class ClientIpMiddleware:
    """Put the real client address in REMOTE_ADDR when settings.CLIENT_IP_HEADER names a
    header a trusted proxy overwrites (CF-Connecting-IP on Render, see settings.py).

    Only that one header is read, never X-Forwarded-For, whose first entries the client
    chooses. Without the setting, or without the header on a request, REMOTE_ADDR is kept.
    """

    sync_capable = True
    async_capable = True

    def __init__(self, get_response: Callable[[HttpRequest], Any]) -> None:
        self.get_response = get_response
        self.is_async = iscoroutinefunction(get_response)
        if self.is_async:
            markcoroutinefunction(self)

    def __call__(self, request: HttpRequest) -> Any:
        self._apply(request)
        if self.is_async:
            return self._acall(request)
        return self.get_response(request)

    async def _acall(self, request: HttpRequest) -> Any:
        response: Awaitable[Any] = self.get_response(request)
        return await response

    @staticmethod
    def _apply(request: HttpRequest) -> None:
        header = getattr(settings, "CLIENT_IP_HEADER", "")
        if not header:
            return
        key = "HTTP_" + header.upper().replace("-", "_")
        value = str(request.META.get(key, "")).strip()
        if value:
            request.META["REMOTE_ADDR"] = value
