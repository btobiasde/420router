"use client";

import PropTypes from "prop-types";
import ThemeToggle from "../ThemeToggle";

export default function AuthLayout({ children }) {
  return (
    <div className="min-h-screen flex flex-col relative bg-bg">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle variant="card" />
      </div>
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 z-10 w-full">
        {children}
      </main>
    </div>
  );
}

AuthLayout.propTypes = {
  children: PropTypes.node.isRequired,
};
