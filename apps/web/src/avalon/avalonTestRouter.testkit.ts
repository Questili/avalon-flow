import type { AnyRouter } from "@tanstack/react-router";

// Router Core installs permanent scroll and pagehide listeners even for memory history.
// Scope just those synchronous constructor registrations to the test screen.
function scopeListener(target: EventTarget, type: string, signal: AbortSignal) {
  const own = Object.getOwnPropertyDescriptor(target, "addEventListener");
  const add = target.addEventListener.bind(target);
  target.addEventListener = (name, listener, options) => {
    if (name !== type) return add(name, listener, options);
    const init = typeof options === "boolean" ? { capture: options } : options;
    add(name, listener, { signal, ...init });
  };
  return {
    [Symbol.dispose]() {
      if (own) Object.defineProperty(target, "addEventListener", own);
      else Reflect.deleteProperty(target, "addEventListener");
    },
  };
}

export function ownTestRouter(path: string | false, create: (path: string) => AnyRouter) {
  if (path === false) return undefined;
  const controller = new AbortController();
  using _scroll = scopeListener(document, "scroll", controller.signal);
  using _pagehide = scopeListener(window, "pagehide", controller.signal);
  let router: AnyRouter;
  try {
    router = create(path);
  } catch (error) {
    controller.abort();
    throw error;
  }
  return {
    router,
    dispose() {
      controller.abort();
      if (window.__TSR_ROUTER__ === router) delete window.__TSR_ROUTER__;
    },
  };
}
