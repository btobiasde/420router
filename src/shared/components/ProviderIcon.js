"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { getProviderIconSrc, markProviderIconMissing, rememberNodeIcons } from "@/shared/utils/providerIcon";
import { fetchJson } from "@/shared/services/clientFetchCache";
import { providerIconToneClass } from "@/shared/constants/providerIconTone";

let nodeIconsPromise = null;
let nodeIconsLoaded = false;

function loadNodeIcons() {
  if (nodeIconsPromise) return nodeIconsPromise;
  nodeIconsPromise = fetchJson("/api/provider-nodes")
    .then((data) => {
      if (data && Array.isArray(data.nodes)) rememberNodeIcons(data.nodes);
    })
    .catch(() => {})
    .then(() => {
      nodeIconsLoaded = true;
    });
  return nodeIconsPromise;
}

function compatibleNodeId(providerId, src) {
  const id = typeof providerId === "string" ? providerId.trim().toLowerCase() : "";
  if (id.startsWith("openai-compatible-") || id.startsWith("anthropic-compatible-")) return id;
  const m = typeof src === "string" ? src.match(/^\/providers\/((?:openai|anthropic)-compatible-[^/]+)\.(?:png|svg)$/i) : null;
  return m ? m[1].toLowerCase() : "";
}

function resolveSrc(src, providerId) {
  if (providerId) return getProviderIconSrc(providerId);
  if (!src) return null;
  const m = String(src).match(/^\/providers\/([^/]+)\.(png|svg)$/i);
  if (m) return getProviderIconSrc(m[2].toLowerCase() === "png" ? m[1] : m[0]);
  return src;
}

export default function ProviderIcon({
  src,
  providerId,
  alt,
  size = 32,
  className = "",
  fallbackText = "?",
  fallbackColor,
}) {
  const resolvedSrc = resolveSrc(src, providerId);
  const [failedSrc, setFailedSrc] = useState(null);
  const [svgFallbackFor, setSvgFallbackFor] = useState(null);
  const [, setNodeIconsVersion] = useState(0);
  const nodeId = compatibleNodeId(providerId, src);

  useEffect(() => {
    if (!nodeId || nodeIconsLoaded) return;
    const current = getProviderIconSrc(nodeId);
    if (current && current !== "/providers/oai-cc.png" && current !== "/providers/oai-r.png" && current !== "/providers/anthropic-m.png") return;
    let alive = true;
    loadNodeIcons().then(() => {
      if (alive) setNodeIconsVersion((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [nodeId]);

  const errored = failedSrc === resolvedSrc;
  const svgFallback = svgFallbackFor === resolvedSrc;

  const effectiveSrc =
    svgFallback && typeof resolvedSrc === "string" && resolvedSrc.endsWith(".png")
      ? `${resolvedSrc.slice(0, -4)}.svg`
      : resolvedSrc;

  if (!effectiveSrc || errored) {
    return (
      <span
        className={`inline-flex items-center justify-center font-bold rounded-none ${className}`.trim()}
        style={{
          width: size,
          height: size,
          color: fallbackColor,
          fontSize: Math.max(10, Math.floor(size * 0.38)),
        }}
      >
        {fallbackText}
      </span>
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      width={size}
      height={size}
      className={`object-contain ${providerIconToneClass(effectiveSrc)} ${className}`.trim()}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (!svgFallback && effectiveSrc.endsWith(".png")) {
          setSvgFallbackFor(resolvedSrc);
          return;
        }
        const m = resolveSrc ? String(resolvedSrc).match(/^\/providers\/([^/]+\.(?:png|svg))$/i) : null;
        if (m) markProviderIconMissing(m[1]);
        if (providerId) markProviderIconMissing(providerId);
        setFailedSrc(resolvedSrc);
      }}
    />
  );
}

ProviderIcon.propTypes = {
  src: PropTypes.string,
  providerId: PropTypes.string,
  alt: PropTypes.string,
  size: PropTypes.number,
  className: PropTypes.string,
  fallbackText: PropTypes.string,
  fallbackColor: PropTypes.string,
};
