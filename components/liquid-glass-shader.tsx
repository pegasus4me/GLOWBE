"use client";

import { useEffect, useRef } from "react";

const VERTEX_SHADER = `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  vec2 point = vec2(
    float((gl_VertexID << 1) & 2),
    float(gl_VertexID & 2)
  );
  vUv = point;
  gl_Position = vec4(point * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragmentColor;

uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform float uTime;
uniform float uMotion;
uniform float uRadiusPx;
uniform float uInsetPx;
uniform float uIntensity;

float roundedBoxDistance(vec2 point, vec2 halfSize, float radius) {
  vec2 quadrant = abs(point) - halfSize + radius;
  return min(max(quadrant.x, quadrant.y), 0.0)
    + length(max(quadrant, 0.0)) - radius;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 point = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 pointer = (uPointer - 0.5) * vec2(aspect, 1.0);
  float time = uTime * uMotion;

  float waveA = dot(point, vec2(8.0, 5.3));
  float waveB = dot(point, vec2(-5.1, 7.2));
  float pointerDistance = length(point - pointer);
  float ripple = uPointerActive
    * exp(-7.0 * pointerDistance)
    * sin(29.0 * pointerDistance - 2.8 * time);

  float height = sin(waveA + 0.55 * time)
    + 0.55 * sin(waveB - 0.43 * time)
    + 0.22 * sin(waveA + waveB + 0.30 * time)
    + 0.30 * ripple;

  vec2 gradient = vec2(dFdx(height), dFdy(height)) * uResolution.y;
  vec3 normal = normalize(vec3(-gradient * 0.035, 1.0));
  vec2 lightPosition = mix(
    vec2(-0.35, 0.55),
    clamp(pointer - point, vec2(-0.8), vec2(0.8)),
    0.45 * uPointerActive
  );
  vec3 lightDirection = normalize(vec3(lightPosition, 0.75));
  float normalLight = max(dot(normal, lightDirection), 0.0);
  float specular = 0.70 * pow(normalLight, 26.0)
    + 0.30 * pow(normalLight, 72.0);
  float caustic = smoothstep(
    0.74,
    1.0,
    0.5 + 0.5 * sin(5.0 * height + waveA - waveB)
  );
  float pointerGlow = uPointerActive
    * exp(-12.0 * pointerDistance * pointerDistance);

  vec2 pixelPosition = (vUv - 0.5) * uResolution;
  vec2 halfSize = max(vec2(1.0), 0.5 * uResolution - vec2(uInsetPx));
  float radius = clamp(uRadiusPx, 0.0, min(halfSize.x, halfSize.y));
  float distanceToBox = roundedBoxDistance(pixelPosition, halfSize, radius);
  float antialiasWidth = max(fwidth(distanceToBox), 0.75);
  float inside = 1.0 - smoothstep(-antialiasWidth, antialiasWidth, distanceToBox);
  float edge = exp2(-0.72 * abs(distanceToBox));

  vec3 ice = vec3(0.56, 0.80, 1.00);
  vec3 rose = vec3(1.00, 0.72, 0.92);
  vec3 tint = mix(
    ice,
    rose,
    0.5 + 0.5 * sin(0.25 * waveA - 0.18 * waveB)
  );
  float whitening = clamp(
    0.72 * specular
      + 0.18 * caustic
      + 0.50 * edge
      + 0.18 * pointerGlow,
    0.0,
    1.0
  );
  vec3 color = mix(tint, vec3(1.0), whitening);
  float alpha = inside * (
      0.010
      + 0.105 * specular
      + 0.024 * caustic
      + 0.030 * pointerGlow
    )
    + edge * (0.065 + 0.075 * pointerGlow);
  alpha = min(alpha * uIntensity, 0.30);

  fragmentColor = vec4(color * alpha, alpha);
}
`;

type LiquidGlassShaderProps = {
  variant: "panel" | "prompt";
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Unable to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const details = gl.getShaderInfoLog(shader) ?? "Unknown shader compile error";
    gl.deleteShader(shader);
    throw new Error(details);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext) {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to create WebGL program");
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const details = gl.getProgramInfoLog(program) ?? "Unknown shader link error";
    gl.deleteProgram(program);
    throw new Error(details);
  }
  return program;
}

export function LiquidGlassShader({ variant }: LiquidGlassShaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });
    if (!gl) {
      canvas.hidden = true;
      return;
    }

    let program: WebGLProgram | null = null;
    let vertexArray: WebGLVertexArrayObject | null = null;
    let frameId = 0;
    let lastFrameAt = 0;
    let startedAt = performance.now();
    let contextLost = false;
    let onscreen = true;
    let pointerX = 0.5;
    let pointerY = 0.5;
    let targetPointerX = 0.5;
    let targetPointerY = 0.5;
    let pointerActive = 0;
    let targetPointerActive = 0;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let locations: {
      resolution: WebGLUniformLocation | null;
      pointer: WebGLUniformLocation | null;
      pointerActive: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
      motion: WebGLUniformLocation | null;
      radius: WebGLUniformLocation | null;
      inset: WebGLUniformLocation | null;
      intensity: WebGLUniformLocation | null;
    } | null = null;

    const setupResources = () => {
      program = createProgram(gl);
      vertexArray = gl.createVertexArray();
      locations = {
        resolution: gl.getUniformLocation(program, "uResolution"),
        pointer: gl.getUniformLocation(program, "uPointer"),
        pointerActive: gl.getUniformLocation(program, "uPointerActive"),
        time: gl.getUniformLocation(program, "uTime"),
        motion: gl.getUniformLocation(program, "uMotion"),
        radius: gl.getUniformLocation(program, "uRadiusPx"),
        inset: gl.getUniformLocation(program, "uInsetPx"),
        intensity: gl.getUniformLocation(program, "uIntensity"),
      };
      gl.useProgram(program);
      gl.bindVertexArray(vertexArray);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      canvas.hidden = false;
    };

    const resize = () => {
      const bounds = host.getBoundingClientRect();
      const deviceScale = window.innerWidth < 700
        ? Math.min(window.devicePixelRatio || 1, 1.15)
        : Math.min(window.devicePixelRatio || 1, 1.5);
      const width = Math.max(1, Math.round(bounds.width * deviceScale));
      const height = Math.max(1, Math.round(bounds.height * deviceScale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      return deviceScale;
    };

    const draw = (now: number) => {
      if (!program || !locations || contextLost) return;
      const deviceScale = resize();
      const radius = Number.parseFloat(getComputedStyle(host).borderRadius) || 24;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(vertexArray);
      gl.uniform2f(locations.resolution, canvas.width, canvas.height);
      gl.uniform2f(locations.pointer, pointerX, pointerY);
      gl.uniform1f(locations.pointerActive, pointerActive);
      gl.uniform1f(locations.time, ((now - startedAt) * 0.001) % 4096);
      gl.uniform1f(locations.motion, reducedMotion.matches ? 0 : 1);
      gl.uniform1f(locations.radius, radius * deviceScale);
      gl.uniform1f(locations.inset, 1.25 * deviceScale);
      gl.uniform1f(locations.intensity, variant === "panel" ? 1 : 0.82);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const render = (now: number) => {
      if (contextLost) return;
      if (onscreen && document.visibilityState === "visible" && now - lastFrameAt >= 32) {
        pointerX += (targetPointerX - pointerX) * 0.12;
        pointerY += (targetPointerY - pointerY) * 0.12;
        pointerActive += (targetPointerActive - pointerActive) * 0.11;
        draw(now);
        lastFrameAt = now;
      }
      frameId = window.requestAnimationFrame(render);
    };

    const drawReducedMotionFrame = () => {
      if (!reducedMotion.matches) return;
      pointerX = targetPointerX;
      pointerY = targetPointerY;
      pointerActive = targetPointerActive;
      draw(performance.now());
    };

    const onPointerMove = (event: PointerEvent) => {
      const bounds = host.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      targetPointerX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
      targetPointerY = Math.max(0, Math.min(1, 1 - (event.clientY - bounds.top) / bounds.height));
      targetPointerActive = 1;
      drawReducedMotionFrame();
    };
    const onPointerLeave = () => {
      targetPointerActive = 0;
      drawReducedMotionFrame();
    };
    const onMotionPreferenceChange = () => {
      window.cancelAnimationFrame(frameId);
      if (reducedMotion.matches) drawReducedMotionFrame();
      else frameId = window.requestAnimationFrame(render);
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      window.cancelAnimationFrame(frameId);
    };
    const onContextRestored = () => {
      contextLost = false;
      startedAt = performance.now();
      try {
        setupResources();
        if (reducedMotion.matches) drawReducedMotionFrame();
        else frameId = window.requestAnimationFrame(render);
      } catch {
        canvas.hidden = true;
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      if (reducedMotion.matches) drawReducedMotionFrame();
    });
    resizeObserver.observe(host);
    const intersectionObserver = "IntersectionObserver" in window
      ? new IntersectionObserver(([entry]) => { onscreen = entry?.isIntersecting ?? true; }, { threshold: 0.01 })
      : null;
    intersectionObserver?.observe(host);
    host.addEventListener("pointermove", onPointerMove, { passive: true });
    host.addEventListener("pointerleave", onPointerLeave, { passive: true });
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
    reducedMotion.addEventListener("change", onMotionPreferenceChange);

    try {
      setupResources();
      if (reducedMotion.matches) drawReducedMotionFrame();
      else frameId = window.requestAnimationFrame(render);
    } catch {
      canvas.hidden = true;
    }

    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      intersectionObserver?.disconnect();
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      reducedMotion.removeEventListener("change", onMotionPreferenceChange);
      if (!contextLost) {
        if (vertexArray) gl.deleteVertexArray(vertexArray);
        if (program) gl.deleteProgram(program);
      }
    };
  }, [variant]);

  return (
    <canvas
      ref={canvasRef}
      className={`liquid-glass-shader is-${variant}`}
      aria-hidden="true"
    />
  );
}
