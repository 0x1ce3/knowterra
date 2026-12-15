"""Shared access to rendered course assets."""

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from hashlib import sha256
import hmac
import os
from pathlib import Path
import re
import shutil
from tempfile import NamedTemporaryFile
from urllib.parse import quote, urlsplit
from xml.etree import ElementTree

import httpx


class AssetStorageError(OSError):
    """An asset backend failed without exposing credentials or upstream response bodies."""


def _key_parts(key: str) -> list[str]:
    parts = key.split("/")
    if (any(part in {"", ".", ".."} or part.endswith((".", " ")) for part in parts)
            or any(char in key for char in '\\:<>"|?*')
            or any(ord(char) < 32 or ord(char) == 127 for char in key)):
        raise ValueError("Invalid asset key")
    return parts


class AssetStorage(ABC):
    backend: str

    @abstractmethod
    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None: ...

    @abstractmethod
    def get_bytes(self, key: str) -> bytes | None: ...

    @abstractmethod
    def exists(self, key: str) -> bool: ...

    @abstractmethod
    def delete_prefix(self, prefix: str) -> None:
        """Delete descendants of a non-empty directory prefix."""


class LocalAssetStorage(AssetStorage):
    backend = "local"

    def __init__(self, root: Path):
        self.root = root.resolve()

    def path(self, key: str) -> Path:
        target = self.root.joinpath(*_key_parts(key))
        if target.resolve() != target:
            raise ValueError("Asset path must not redirect through a filesystem link")
        return target

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        target = self.path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=target.parent, delete=False) as temp:
            staging = Path(temp.name)
            try:
                temp.write(data)
                temp.close()
                staging.replace(target)
            finally:
                temp.close()
                staging.unlink(missing_ok=True)

    def get_bytes(self, key: str) -> bytes | None:
        try:
            return self.path(key).read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            return None

    def exists(self, key: str) -> bool:
        return self.path(key).is_file()

    def delete_prefix(self, prefix: str) -> None:
        folder = self.path(prefix.removesuffix("/"))
        if folder.is_dir():
            shutil.rmtree(folder)


class ObsAssetStorage(AssetStorage):
    backend = "obs"

    def __init__(self, endpoint: str, bucket: str, access_key: str, secret_key: str, prefix: str = "knowterra/",
                 *, region: str | None = None, transport: httpx.BaseTransport | None = None):
        url = urlsplit(endpoint if "://" in endpoint else "https://" + endpoint)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.path not in {"", "/"} or url.query or url.fragment):
            raise ValueError("OBS endpoint must be an HTTPS hostname")
        if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", bucket):
            raise ValueError("Invalid OBS bucket name")
        endpoint_host = url.hostname.removeprefix(bucket + ".")
        inferred = re.match(r"obs(?:-internal)?\.([^.]+)\.", endpoint_host)
        self._region = region or (inferred[1] if inferred else None)
        if not self._region or not re.fullmatch(r"[a-z0-9-]+", self._region):
            raise ValueError("Cannot infer OBS region. Set KNOWTERRA_OBS_REGION.")
        if not access_key or not secret_key:
            raise ValueError("Both OBS access key and secret key are required")
        self._host = f"{bucket}.{endpoint_host}" + (f":{url.port}" if url.port else "")
        self._prefix = "/".join(_key_parts(prefix.removesuffix("/"))) + "/"
        self._access_key = access_key
        self._secret_key = secret_key
        self._transport = transport

    def _object_key(self, key: str) -> str:
        return self._prefix + "/".join(_key_parts(key))

    def _signed_headers(self, method: str, path: str, query: str, timestamp: datetime,
                        content_type: str | None = None) -> dict[str, str]:
        date = timestamp.strftime("%Y%m%d")
        instant = timestamp.strftime("%Y%m%dT%H%M%SZ")
        scope = f"{date}/{self._region}/s3/aws4_request"
        payload = "UNSIGNED-PAYLOAD"
        headers = {"host": self._host, "x-amz-content-sha256": payload, "x-amz-date": instant}
        if content_type:
            headers["content-type"] = content_type
        signed_headers = ";".join(sorted(headers))
        canonical_headers = "".join(f"{key}:{' '.join(headers[key].split())}\n" for key in sorted(headers))
        canonical = "\n".join((method, path, query, canonical_headers, signed_headers, payload))
        string_to_sign = "\n".join(("AWS4-HMAC-SHA256", instant, scope, sha256(canonical.encode()).hexdigest()))
        signing_key = ("AWS4" + self._secret_key).encode()
        for part in (date, self._region, "s3", "aws4_request"):
            signing_key = hmac.digest(signing_key, part.encode(), "sha256")
        signature = hmac.new(signing_key, string_to_sign.encode(), sha256).hexdigest()
        headers["authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={self._access_key}/{scope},"
            f"SignedHeaders={signed_headers},Signature={signature}"
        )
        return headers

    def _request(self, client: httpx.Client, method: str, key: str = "",
                 *, params: dict[str, str] | None = None, data: bytes | None = None,
                 content_type: str | None = None, missing_ok: bool = False) -> httpx.Response:
        path = quote("/" + key, safe="/-._~")
        query = "&".join(f"{name}={value}" for name, value in sorted(
            (quote(name, safe="-._~"), quote(value, safe="-._~")) for name, value in (params or {}).items()
        ))
        headers = self._signed_headers(method, path, query, datetime.now(timezone.utc), content_type)
        try:
            response = client.request(method, f"https://{self._host}{path}" + ("?" + query if query else ""),
                                      headers=headers, content=data)
        except httpx.HTTPError:
            raise AssetStorageError(f"OBS {method} request failed") from None
        if not response.is_success and not (missing_ok and response.status_code == 404):
            raise AssetStorageError(f"OBS {method} returned HTTP {response.status_code}")
        return response

    def _client(self) -> httpx.Client:
        return httpx.Client(timeout=httpx.Timeout(20, connect=5), follow_redirects=False,
                            transport=self._transport, trust_env=False)

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        with self._client() as client:
            self._request(client, "PUT", self._object_key(key), data=data, content_type=content_type)

    def get_bytes(self, key: str) -> bytes | None:
        with self._client() as client:
            response = self._request(client, "GET", self._object_key(key), missing_ok=True)
            return None if response.status_code == 404 else response.content

    def exists(self, key: str) -> bool:
        with self._client() as client:
            return self._request(client, "HEAD", self._object_key(key), missing_ok=True).is_success

    def delete_prefix(self, prefix: str) -> None:
        directory = self._object_key(prefix.removesuffix("/")) + "/"
        marker = ""
        with self._client() as client:
            while True:
                params = {"prefix": directory, "max-keys": "1000"}
                if marker:
                    params["marker"] = marker
                response = self._request(client, "GET", params=params)
                try:
                    listing = ElementTree.fromstring(response.content)
                except ElementTree.ParseError:
                    raise AssetStorageError("OBS returned an unreadable bucket listing") from None
                if listing.tag.rsplit("}", 1)[-1] != "ListBucketResult":
                    raise AssetStorageError("OBS returned an unexpected bucket listing")
                keys = [item.text or "" for item in listing.findall("{*}Contents/{*}Key")]
                if any(not key.startswith(directory) for key in keys):
                    raise AssetStorageError("OBS listed an object outside the requested prefix")
                try:
                    for key in keys:
                        _key_parts(key)
                except ValueError:
                    raise AssetStorageError("OBS listed an invalid object key") from None
                truncated = listing.findtext("{*}IsTruncated", "false").strip().lower() == "true"
                next_marker = listing.findtext("{*}NextMarker") or (keys[-1] if keys else "")
                if truncated and (not next_marker.startswith(directory) or next_marker <= marker):
                    raise AssetStorageError("OBS listing did not advance the object marker")
                for key in keys:
                    self._request(client, "DELETE", key, missing_ok=True)
                if not truncated:
                    return
                marker = next_marker


def create_asset_storage(root: Path) -> AssetStorage:
    values = [os.environ.get(f"KNOWTERRA_OBS_{name}", "").strip()
              for name in ("ENDPOINT", "BUCKET", "ACCESS_KEY", "SECRET_KEY")]
    if not any(values):
        return LocalAssetStorage(root)
    if not all(values):
        raise ValueError("Set all KNOWTERRA_OBS_ENDPOINT, BUCKET, ACCESS_KEY and SECRET_KEY variables.")
    return ObsAssetStorage(*values, region=os.environ.get("KNOWTERRA_OBS_REGION") or None)
