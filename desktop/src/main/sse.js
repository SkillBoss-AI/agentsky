"use strict";

function createSseParser(onEvent) {
  let buffer = "";
  let event = { id: null, type: "message", data: [] };

  const dispatch = () => {
    if (event.data.length > 0) onEvent({ id: event.id, type: event.type, data: event.data.join("\n") });
    event = { id: null, type: "message", data: [] };
  };

  const line = (text) => {
    if (text === "") return dispatch();
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon === -1 ? text : text.slice(0, colon);
    const value = colon === -1 ? "" : text.slice(colon + 1).replace(/^ /, "");
    if (field === "id") event.id = value;
    else if (field === "event") event.type = value;
    else if (field === "data") event.data.push(value);
  };

  return {
    feed(chunk) {
      buffer += chunk;
      let end;
      while ((end = buffer.search(/\r\n|\n|\r/)) !== -1) {
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + (buffer.startsWith("\r\n", end) ? 2 : 1));
        line(text);
      }
    },
  };
}

module.exports = { createSseParser };
