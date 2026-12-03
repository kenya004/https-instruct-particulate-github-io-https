"""Presentation-only localization. Stored mesh, request and editing data stay intact."""
import hashlib
import inspect
import json
import re
from functools import lru_cache
from pathlib import Path

import streamlit as raw_st


CATALOG = json.loads(Path(__file__).with_name("ui_en.json").read_text(encoding="utf-8"))
JAPANESE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")
FIELD = re.compile(r"\{(\d+)\}")


def _pattern(source):
    return re.compile("^" + "".join(r"([\s\S]*?)" if FIELD.fullmatch(s) else re.escape(s)
                                  for s in re.split(r"(\{\d+\})", source)) + "$")


TEMPLATES = [(_pattern(j), e) for j, e in sorted(CATALOG.items(), key=lambda p: -len(FIELD.sub("", p[0]))) if FIELD.search(j)]
FRAGMENTS = [(j, e) for j, e in sorted(CATALOG.items(), key=lambda p: -len(p[0])) if not FIELD.search(j)]


@lru_cache(maxsize=4096)
def local_english(text):
    if not JAPANESE.search(text):
        return text
    if text in CATALOG:
        return CATALOG[text]
    for pattern, english in TEMPLATES:
        match = pattern.fullmatch(text)
        if match:
            values = [local_english(s) for s in match.groups()]
            if all(s is not None for s in values):
                return FIELD.sub(lambda m: values[int(m[1])], english)
    if ": " in text:
        prefix, message = text.split(": ", 1)
        left, right = local_english(prefix), local_english(message)
        if left is not None and right is not None:
            return left + ": " + right
    result = text
    for japanese, english in FRAGMENTS:
        result = result.replace(japanese, english)
    result = result.replace("、", ", ").replace("：", ": ").replace("（", " (").replace("）", ")")
    return None if JAPANESE.search(result) else result


def language():
    return "en" if raw_st.session_state.get("ui_language") == "en" else "ja"


def translate(text):
    if not isinstance(text, str) or language() != "en":
        return text
    cache = raw_st.session_state.get("ui_text_translations", {})
    if text in cache:
        return cache[text]
    local = local_english(text)
    if local is not None:
        return local
    if len(text) <= 4000:
        raw_st.session_state.setdefault("ui_pending_translations", {})[text] = True
    return "Translation unavailable." if raw_st.session_state.get("ui_translation_error") else "Translating…"


def presented(value):
    if language() != "en":
        return value
    if isinstance(value, str):
        return translate(value)
    if isinstance(value, dict):
        return {translate(k): presented(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [presented(v) for v in value]
    if hasattr(value, "columns") and hasattr(value, "map"):
        return value.map(presented).rename(columns=translate)
    return value


def presented_figure(figure):
    if language() != "en":
        return figure
    import plotly.graph_objects as go
    result = go.Figure(figure)
    if result.layout.title.text:
        result.layout.title.text = translate(result.layout.title.text)
    for axis in (result.layout.scene.xaxis, result.layout.scene.yaxis, result.layout.scene.zaxis):
        if axis.title.text:
            axis.title.text = translate(axis.title.text)
    for trace in result.data:
        for attr in ("name", "hovertemplate", "text", "hovertext"):
            value = getattr(trace, attr, None)
            if isinstance(value, str):
                setattr(trace, attr, translate(value))
    return result


def _toggle_language():
    raw_st.session_state["ui_language"] = "ja" if language() == "en" else "en"


def language_button(*, key="ui_language_toggle"):
    raw_st.button("Switch to Japanese" if language() == "en" else "English",
                  key=key, on_click=_toggle_language, width="stretch")


def finish_translations(client):
    """One cached batch for new generated prose; never rerun recognition or segmentation."""
    if language() != "en":
        return
    pending = raw_st.session_state.get("ui_pending_translations", {})
    cache = raw_st.session_state.setdefault("ui_text_translations", {})
    missing = [s for s in pending if s not in cache]
    if missing and not raw_st.session_state.get("ui_translation_error"):
        try:
            with raw_st.spinner("Translating generated text…"):
                for start in range(0, len(missing), 32):
                    batch = missing[start:start + 32]
                    response = client.translate(batch)
                    output = response.get("translations")
                    if (not isinstance(output, list) or len(output) != len(batch)
                            or any(not isinstance(s, str) or not s.strip() or JAPANESE.search(s) for s in output)):
                        raise ValueError("Invalid translation response")
                    cache.update(zip(batch, output))
            raw_st.session_state["ui_pending_translations"] = {}
            raw_st.rerun()
        except Exception:
            raw_st.session_state["ui_translation_error"] = True
    if raw_st.session_state.get("ui_translation_error"):
        raw_st.warning("Some generated text could not be translated. Update and restart the WSL backend, then retry. You can also switch back to Japanese.")
        if raw_st.button("Retry translation", key="retry_ui_translation"):
            raw_st.session_state.pop("ui_translation_error", None)
            raw_st.rerun()


class _Status:
    def __init__(self, target):
        self.target = target

    def __enter__(self):
        self.target.__enter__()
        return self

    def __exit__(self, *args):
        return self.target.__exit__(*args)

    def update(self, **kwargs):
        if "label" in kwargs:
            kwargs["label"] = translate(kwargs["label"])
        return self.target.update(**kwargs)


class LocalizedStreamlit:
    """Localize values at rendering boundaries, retaining canonical widget options."""
    widgets = {"button", "download_button", "checkbox", "toggle", "selectbox", "multiselect", "radio",
               "slider", "select_slider", "number_input", "text_input", "text_area", "file_uploader"}
    messages = {"title", "header", "subheader", "caption", "markdown", "text", "write", "error", "warning",
                "info", "success", "status", "spinner", "expander", "metric"}
    tables = {"dataframe", "table", "json"}

    def __getattr__(self, name):
        target = getattr(raw_st, name)
        if name not in self.widgets | self.messages | self.tables | {"plotly_chart"}:
            return target

        def render(*args, **kwargs):
            values = list(args)
            caller = inspect.currentframe().f_back
            original_label = values[0] if values else kwargs.get("label", "")
            if name in self.widgets and "key" not in kwargs:
                identity = f"{caller.f_code.co_filename}:{caller.f_lineno}:{original_label}"
                kwargs["key"] = "ui_" + hashlib.sha256(identity.encode()).hexdigest()[:20]
            if name in {"selectbox", "multiselect", "radio", "select_slider"}:
                format_value = kwargs.get("format_func", str)
                options = list(values[1] if len(values) > 1 else kwargs.get("options", []))
                # Freeze display strings for this render; callbacks may run
                # after the locale changes or outside a ScriptRunContext.
                labels = {str(format_value(v)): translate(format_value(v)) for v in options}
                kwargs["format_func"] = lambda value: labels.get(str(format_value(value)), str(format_value(value)))
                if len(values) > 1:
                    values[1] = options
                else:
                    kwargs["options"] = options
            if values:
                if name == "plotly_chart":
                    values[0] = presented_figure(values[0])
                else:
                    values[0] = presented(values[0]) if name in self.tables or name == "write" else translate(values[0])
            if name == "write":
                values = [presented(v) for v in values]
            for key in ("label", "help", "placeholder", "text"):
                if key in kwargs:
                    kwargs[key] = translate(kwargs[key])
            if name in self.tables and "data" in kwargs:
                kwargs["data"] = presented(kwargs["data"])
            result = target(*values, **kwargs)
            return _Status(result) if name == "status" else result
        return render


st = LocalizedStreamlit()
