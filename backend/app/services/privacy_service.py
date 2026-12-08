import re


def redact_private(value):
    if isinstance(value, str):
        value = re.sub(r"(?<!\d)(1[3-9]\d)(\d{4})(\d{4})(?!\d)", r"\1****\3", value)
        return re.sub(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", "[邮箱已隐藏]", value)
    if isinstance(value, list):
        return [redact_private(v) for v in value]
    if isinstance(value, dict):
        return {k: redact_private(v) for k, v in value.items()}
    return value
