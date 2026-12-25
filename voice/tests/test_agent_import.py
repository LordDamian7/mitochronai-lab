def test_agent_module_imports():
    """Catches syntax errors in the live agent, which other tests don't import."""
    import gaya_voice.frontdesk.agent  # noqa: F401
