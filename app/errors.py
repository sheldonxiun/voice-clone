class AppError(Exception):
    """An expected failure whose message is safe to return to the browser."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
