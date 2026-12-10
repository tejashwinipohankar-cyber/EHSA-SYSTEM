import json
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from flask import current_app


MSG91_FLOW_ENDPOINT = "https://control.msg91.com/api/v5/flow/"


def send_approval_notification(notification):
    auth_key = current_app.config["MSG91_AUTH_KEY"]
    template_id = current_app.config["MSG91_TEMPLATE_ID"]
    if not auth_key or not template_id:
        return {
            "status": "FAILED",
            "message_id": None,
            "error": "MSG91 credentials or the DLT-approved template are not configured.",
            "retryable": False,
        }

    mobile = re.sub(r"\D", "", notification.recipient_number)
    if mobile.startswith("0"):
        mobile = mobile[1:]
    if len(mobile) == 10:
        mobile = "91" + mobile

    body = json.dumps(
        {
            "template_id": template_id,
            "short_url": "0",
            "recipients": [
                {
                    "mobiles": mobile,
                    "VAR1": notification.student.full_name,
                    "VAR2": notification.student.student_id,
                }
            ],
        }
    ).encode("utf-8")
    request = Request(
        MSG91_FLOW_ENDPOINT,
        data=body,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "authkey": auth_key,
        },
        method="POST",
    )

    try:
        with urlopen(request, timeout=12) as response:
            response_body = response.read(64 * 1024)
            status_code = response.status
    except HTTPError as error:
        if 400 <= error.code < 500:
            return {
                "status": "FAILED",
                "message_id": None,
                "error": "MSG91 rejected the SMS request (HTTP {}).".format(error.code),
                "retryable": error.code == 429,
            }
        return {
            "status": "PENDING",
            "message_id": None,
            "error": "MSG91 returned an inconclusive HTTP response ({}); check provider logs before retrying.".format(error.code),
            "retryable": False,
        }
    except (URLError, TimeoutError, OSError):
        return {
            "status": "PENDING",
            "message_id": None,
            "error": "MSG91 did not provide a conclusive response; reconcile with provider logs before retrying.",
            "retryable": False,
        }

    if status_code < 200 or status_code >= 300:
        return {
            "status": "PENDING",
            "message_id": None,
            "error": "MSG91 response could not confirm acceptance; reconcile with provider logs before retrying.",
            "retryable": False,
        }

    try:
        payload = json.loads(response_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        current_app.logger.error("MSG91 returned an unreadable response body.")
        return {
            "status": "PENDING",
            "message_id": None,
            "error": "MSG91 response could not be reconciled; check provider logs before retrying.",
            "retryable": False,
        }

    if not isinstance(payload, dict):
        return {
            "status": "PENDING",
            "message_id": None,
            "error": "MSG91 response did not contain a message status; check provider logs before retrying.",
            "retryable": False,
        }

    provider_type = str(payload.get("type", "")).lower()
    request_id = payload.get("request_id") or payload.get("requestId")
    if not request_id and isinstance(payload.get("data"), dict):
        request_id = payload["data"].get("request_id") or payload["data"].get("id")
    if not request_id and isinstance(payload.get("data"), list) and payload["data"]:
        first_result = payload["data"][0]
        if isinstance(first_result, dict):
            request_id = first_result.get("request_id") or first_result.get("id")

    if provider_type in {"error", "failed", "failure"}:
        return {
            "status": "FAILED",
            "message_id": str(request_id)[:100] if request_id else None,
            "error": "MSG91 rejected the SMS request.",
            "retryable": True,
        }
    if provider_type != "success" or not request_id:
        return {
            "status": "PENDING",
            "message_id": str(request_id)[:100] if request_id else None,
            "error": "MSG91 response was inconclusive; check provider logs before retrying.",
            "retryable": False,
        }

    return {
        "status": "SENT",
        "message_id": str(request_id)[:100],
        "error": None,
        "retryable": False,
    }
