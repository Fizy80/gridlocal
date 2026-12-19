"""Newer API endpoints live here so that server.py rarely needs to change.

server.py calls handle_get / handle_post for any /api path it does not know. Return a response
(the result of handler.respond) when the path is handled, or None to let server.py answer 404.
"""


def handle_get(handler, c, account, path):
    return None


def handle_post(handler, c, account, aid, path, data):
    return None
