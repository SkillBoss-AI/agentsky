// The ACP stdio endpoint this adapter runs: the repo's one implementation
// (harness-kit), with the wire and shutdown behaviour this published CLI has
// always had. tsup bundles the import, so the npm package gains no dependency.
import {
  RpcEndpoint as SharedRpcEndpoint,
  RpcError,
  type RpcHandler,
} from "../../../packages/harness-kit/src/rpc.js";
import { log } from "./config.js";

export { RpcError, type RpcHandler };

export class RpcEndpoint extends SharedRpcEndpoint {
  constructor(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout) {
    super(input, output, {
      // Numeric ids; a client hanging up exits the process without waiting for in-flight work; a result-less response
      // stays undefined; a stray null-id frame is answered as an unknown method.
      idPrefix: null,
      closing: "abandon",
      emptyResult: "undefined",
      nullIdFrame: "answer",
      reportNotificationFailure: log,
    });
  }
}
