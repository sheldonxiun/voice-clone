import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parent.parent
KNOWN_MODELS = frozenset(
    {
        "s1",
        "s2-pro",
        "s2.1-pro",
        "s2.1-pro-free",
        "drama-3",
        "s3-pro",
    }
)


@dataclass(frozen=True)
class Settings:
    api_key: str = field(default="", repr=False)
    model: str = "s2.1-pro-free"
    proxy: str | None = None
    data_dir: Path = ROOT / "data"

    def __post_init__(self) -> None:
        if self.model not in KNOWN_MODELS:
            raise ValueError("FISH_MODEL 不是支持的模型名称，请检查配置；未发起任何请求。")
        if self.proxy:
            try:
                proxy_url = urlsplit(self.proxy)
                valid = proxy_url.scheme in {"http", "https"} and bool(proxy_url.hostname)
                # Accessing port also catches malformed values without echoing them.
                proxy_url.port
            except ValueError:
                valid = False
            if not valid:
                raise ValueError("FISH_PROXY 必须是有效的 HTTP 或 HTTPS 代理地址。")

    @classmethod
    def from_env(cls) -> "Settings":
        file_values = dotenv_values(ROOT / ".env")

        def value(name: str, default: str = "") -> str:
            return str(os.environ.get(name, file_values.get(name) or default)).strip()

        data_dir = Path(value("DATA_DIR", str(ROOT / "data")))
        if not data_dir.is_absolute():
            data_dir = ROOT / data_dir
        return cls(
            api_key=value("FISH_API_KEY"),
            model=value("FISH_MODEL", "s2.1-pro-free"),
            proxy=value("FISH_PROXY") or None,
            data_dir=data_dir,
        )
