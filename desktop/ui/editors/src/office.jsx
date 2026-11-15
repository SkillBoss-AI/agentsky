import { OfficeCanvas } from "@web/editor/office-canvas";

function alert(message, retry) {
  return <p className="editor-note alert" role="alert">{message} <button type="button" className="link" onClick={retry}>Retry</button></p>;
}

export function OfficeEditor({ kind, value, disabled, fileName, onChange, onPendingChange, onUnopened }) {
  return <OfficeCanvas className="office-editor" kind={kind} value={value} disabled={disabled} fileName={fileName}
    onChange={onChange} onPendingChange={onPendingChange} renderAlert={alert} onUnopened={onUnopened} />;
}
