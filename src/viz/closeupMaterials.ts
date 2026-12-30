import { AdditiveBlending, Color, DoubleSide, ShaderMaterial } from 'three';

export const THERMAL_STOPS: [number, string][] = [
  [300, '#242730'],
  [900, '#9e3328'],
  [1600, '#ff731c'],
  [2400, '#ffca52'],
  [3000, '#fff7e7'],
];

const thermalRamp = `
  vec3 thermalColor(float temperature) {
    ${THERMAL_STOPS.map(([, hex], index) => {
      const { r, g, b } = new Color(hex);
      return `const vec3 stop${index} = vec3(${r.toFixed(6)}, ${g.toFixed(6)}, ${b.toFixed(6)});`;
    }).join('\n    ')}
    ${THERMAL_STOPS.slice(1).map(([upper], index) => {
      const [lower] = THERMAL_STOPS[index];
      return `if (temperature <= ${upper}.0) {
      return mix(stop${index}, stop${index + 1}, clamp((temperature - ${lower}.0) / ${upper - lower}.0, 0.0, 1.0));
    }`;
    }).join('\n    ')}
    return stop${THERMAL_STOPS.length - 1};
  }
`;

export function createHeatShieldMaterial(ablatorThickness: number) {
  return new ShaderMaterial({
    uniforms: { uAblatorThickness: { value: ablatorThickness } },
    vertexShader: `
      uniform float uAblatorThickness;
      attribute float aFlux;
      attribute float aTemp;
      attribute float aRecession;
      attribute float aChar;
      varying float vFlux;
      varying float vTemp;
      varying float vChar;
      varying vec3 vNormal;
      varying vec3 vViewPosition;

      void main() {
        float recession = min(aRecession * 8.0, 0.35 * uAblatorThickness);
        vec4 viewPosition = modelViewMatrix * vec4(position - normal * recession, 1.0);
        vFlux = aFlux;
        vTemp = aTemp;
        vChar = aChar;
        vNormal = normalMatrix * normal;
        vViewPosition = viewPosition.xyz;
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      varying float vFlux;
      varying float vTemp;
      varying float vChar;
      varying vec3 vNormal;
      varying vec3 vViewPosition;

      ${thermalRamp}

      float bandDistance(float decade, float center) {
        return abs(fract(decade - center + 0.5) - 0.5);
      }

      float fluxContour(float flux) {
        float decade = log(max(flux, 1.0) / 1e6) / log(10.0);
        // Fractional log10 of the six contour levels, repeated each decade.
        float distanceToBand = min(bandDistance(decade, 0.39794), bandDistance(decade, 0.69897));
        distanceToBand = min(distanceToBand, min(bandDistance(decade, 0.0), bandDistance(decade, 0.30103)));
        distanceToBand = min(distanceToBand, min(bandDistance(decade, 0.60206), bandDistance(decade, 0.90309)));
        float width = clamp(fwidth(decade), 0.002, 0.028);
        float line = 1.0 - smoothstep(0.001, width + 0.001, distanceToBand);
        return line * smoothstep(5e4, 5.5e4, flux);
      }

      void main() {
        vec3 ramp = thermalColor(vTemp);
        float charFraction = clamp(vChar, 0.0, 1.0);
        vec3 charcoal = vec3(0.014, 0.012, 0.011);
        vec3 matte = mix(ramp * 0.75, charcoal, charFraction * 0.85);
        float glow = smoothstep(650.0, 3000.0, vTemp);
        float facing = max(0.0, dot(normalize(vNormal), normalize(-vViewPosition)));
        float rim = pow(1.0 - facing, 3.0);
        vec3 color = matte + ramp * (0.65 + 0.20 * charFraction) * glow;
        color += vec3(0.15, 0.23, 0.32) * rim * 0.18;
        color = mix(color, vec3(0.66, 0.92, 1.0), 0.25 * fluxContour(vFlux));

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createBowShockMaterial(soft: boolean) {
  return new ShaderMaterial({
    defines: { SOFT_SHELL: soft ? 1 : 0 },
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uTemperature: { value: 300 },
    },
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: `
      varying float vRadius;
      varying vec2 vAcrossFlow;
      varying vec3 vNormal;
      varying vec3 vViewPosition;

      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vRadius = uv.x;
        vAcrossFlow = position.yz;
        vNormal = normalMatrix * normal;
        vViewPosition = viewPosition.xyz;
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uTemperature;
      varying float vRadius;
      varying vec2 vAcrossFlow;
      varying vec3 vNormal;
      varying vec3 vViewPosition;

      float hash(vec2 cell) {
        return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
      }

      float valueNoise(vec2 point) {
        vec2 cell = floor(point);
        vec2 f = fract(point);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x),
          mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float radius = clamp(vRadius, 0.0, 1.0);
        vec2 flow = vec2(8.0 * radius - 2.0 * uTime, dot(vAcrossFlow, vec2(2.4, 1.7)));
        float noise = 0.67 * valueNoise(flow) + 0.33 * valueNoise(flow * 2.03 + 13.7);
        float apexHeat = smoothstep(1200.0, 6500.0, uTemperature);
        float localHeat = apexHeat * (1.0 - 0.85 * smoothstep(0.05, 0.95, radius));
        vec3 violet = vec3(0.40, 0.035, 0.90);
        vec3 orange = vec3(1.0, 0.24, 0.035);
        vec3 whiteHot = vec3(1.0, 0.92, 0.68);
        vec3 plasma = mix(violet, orange, smoothstep(0.08, 0.53, localHeat));
        plasma = mix(plasma, whiteHot, smoothstep(0.53, 1.0, localHeat));
        float facing = abs(dot(normalize(vNormal), normalize(-vViewPosition)));
        float rim = 1.0 - facing;
        #if SOFT_SHELL
          float opacity = (0.05 + 0.13 * rim) * (0.86 + 0.24 * noise);
          opacity *= 1.0 - smoothstep(0.45, 1.0, radius);
        #else
          float opacity = (0.16 + 0.45 * rim * rim) * (0.60 + 0.65 * noise);
          opacity *= 1.0 - smoothstep(0.68, 1.0, radius);
        #endif
        gl_FragColor = vec4(plasma, opacity * clamp(uIntensity, 0.0, 1.0));
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createWakeMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0 },
      uPixelRatio: { value: 1 },
    },
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    vertexShader: `
      uniform float uPixelRatio;
      attribute float aFade;
      varying float vFade;

      void main() {
        vFade = clamp(aFade, 0.0, 1.0);
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uPixelRatio * clamp((23.0 + 19.0 * vFade) / max(0.5, -viewPosition.z), 2.0, 14.0);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform float uIntensity;
      varying float vFade;

      void main() {
        float radius = length(2.0 * gl_PointCoord - 1.0);
        float falloff = 1.0 - smoothstep(0.0, 1.0, radius);
        vec3 color = mix(vec3(0.34, 0.04, 0.70), vec3(1.0, 0.28, 0.06), vFade);
        gl_FragColor = vec4(color, falloff * falloff * vFade * clamp(uIntensity, 0.0, 1.0) * 0.72);
        #include <colorspace_fragment>
      }
    `,
  });
}
