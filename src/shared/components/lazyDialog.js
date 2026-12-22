"use client";

import { Suspense, lazy, useState } from "react";

export default function lazyDialog(loader) {
  const Dialog = lazy(loader);

  return function LazyDialog(props) {
    const [opened, setOpened] = useState(false);
    if (props.isOpen && !opened) setOpened(true);
    if (!opened) return null;
    return (
      <Suspense fallback={null}>
        <Dialog {...props} />
      </Suspense>
    );
  };
}
