// Loaded only in an opaque-origin sandbox. Never interpolate a reply into
// executable code, allow navigations or fetch resources referenced by it.
window.addEventListener("message", async function render(event) {
  if (
    parent === window ||
    event.source !== parent ||
    event.origin !== location.origin
  )
    return;
  window.removeEventListener("message", render);
  const { format, source } = event.data;
  if (format === "svg") {
    const img = document.createElement("img");
    img.style.cssText =
      "display:block;width:100%;height:100dvh;object-fit:contain";
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
    document.body.append(img);
    return;
  }
  if (format === "html") {
    const template = document.createElement("template");
    template.innerHTML = source;
    const content = template.content;
    content
      .querySelectorAll(
        "base,meta,script,iframe,frame,object,embed,link,portal,template,animate,animateMotion,animateTransform,set",
      )
      .forEach((el) => el.remove());
    for (const el of content.querySelectorAll("*")) {
      for (const name of el.getAttributeNames()) {
        if (
          /^on|href$|^srcdoc$|^action$|^formaction$|^target$|^autofocus$/i.test(
            name,
          )
        )
          el.removeAttribute(name);
      }
    }
    for (const img of content.querySelectorAll("img")) {
      if (!img.getAttribute("src")?.startsWith("data:image/"))
        img.replaceWith(img.alt);
    }
    document.body.style.padding = "12px";
    document.body.replaceChildren(content);
    return;
  }
  if (format !== "mermaid") return;
  const host = document.createElement("div");
  host.id = "diagram";
  host.textContent = "Rendering diagram…";
  document.body.append(host);
  try {
    const library = document.createElement("script");
    library.src = "/mermaid.min.js";
    await new Promise((resolve, reject) => {
      library.onload = resolve;
      library.onerror = reject;
      document.head.append(library);
    });
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "neutral",
      suppressErrorRendering: true,
    });
    const { svg } = await mermaid.render("chart", source);
    host.innerHTML = svg;
    host.querySelectorAll("a").forEach((a) => a.replaceWith(...a.childNodes));
  } catch {
    host.textContent = "Couldn’t render this diagram.";
  }
});
