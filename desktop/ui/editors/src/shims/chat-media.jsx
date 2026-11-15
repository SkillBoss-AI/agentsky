import { useState } from "react";

export function ChatMedia({ src, alt }) {
  const [shown, setShown] = useState(src.startsWith("data:"));
  if (shown) return <img className="doc-image" src={src} alt={alt} />;
  return <button type="button" className="doc-image-hold" onClick={() => setShown(true)}>{alt ? `Show image: ${alt}` : "Show image"}</button>;
}
