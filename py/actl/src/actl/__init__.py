"""actl — the agent control CLI (RFC-0019).

Installed in every agent pod; gives the agent an explicit way to call back
into the platform from a shell (`actl message post "…"`). Configured by two
environment variables, ``ACTL_BASE_URL`` and ``ACTL_AUTH_TOKEN``; ships as a
self-contained zipapp that updates itself over the air (see ``actl.update``).
"""

__version__ = "0.4.54"
