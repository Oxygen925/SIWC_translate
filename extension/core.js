(function (root) {
  function splitText(text, limit = 4000) {
    const chars = Array.from(text),
      out = [];
    while (chars.length) {
      let end = Math.min(limit, chars.length);
      if (end < chars.length) {
        const chunk = chars.slice(0, end).join("");
        const m = [...chunk.matchAll(/[.!?。！？]\s+/gu)].pop();
        if (m && [...chunk.slice(0, m.index + m[0].length)].length > limit / 2)
          end = [...chunk.slice(0, m.index + m[0].length)].length;
      }
      out.push(chars.splice(0, end).join(""));
    }
    return out;
  }
  function validResult(sent, result) {
    if (!Array.isArray(result) || result.length !== sent.length) return false;
    const ids = new Set(sent.map((x) => x.id));
    return (
      result.every(
        (x) =>
          x &&
          typeof x.text === "string" &&
          [...x.text].length <= 16000 &&
          ids.delete(x.id),
      ) && ids.size === 0
    );
  }
  function planPortion(text, offset, limit = 40000, batch = 4000) {
    const chars = Array.from(text);
    const portion = chars.slice(offset, offset + limit).join("");
    return {
      parts: splitText(portion, batch),
      next: Math.min(chars.length, offset + limit),
      total: chars.length,
    };
  }
  const api = { splitText, validResult, planPortion };
  if (typeof module !== "undefined") module.exports = api;
  root.SiwcCore = api;
})(globalThis);
