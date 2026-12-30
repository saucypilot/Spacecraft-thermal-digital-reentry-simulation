import { AdditiveBlending, BackSide, ShaderMaterial, Vector3, type Texture } from 'three';

// World-space direction toward the sun, shared by the two shading models.
const sunDirection = new Vector3(-0.32, 0.56, 0.76).normalize();

const sphereVertexShader = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPosition;

  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vUv = uv;
    vNormal = normalMatrix * normal;
    vViewPosition = viewPosition.xyz;
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const sphereLighting = `
  uniform vec3 uSunDirection;
  varying vec3 vNormal;
  varying vec3 vViewPosition;

  float sunIncidence(vec3 normal) {
    return dot(normal, normalize(mat3(viewMatrix) * uSunDirection));
  }
`;

export function createEarthMaterial(texture: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uAlbedo: { value: texture },
      uSunDirection: { value: sunDirection.clone() },
    },
    vertexShader: sphereVertexShader,
    fragmentShader: `
      uniform sampler2D uAlbedo;
      varying vec2 vUv;
      ${sphereLighting}

      void main() {
        vec3 normal = normalize(vNormal);
        float sun = sunIncidence(normal);
        float daylight = smoothstep(-0.18, 0.35, sun);
        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        vec3 night = albedo * vec3(0.09, 0.15, 0.24) + vec3(0.002, 0.004, 0.009);
        vec3 day = albedo * (0.62 + 0.55 * max(sun, 0.0));

        float facing = max(0.0, dot(normal, normalize(-vViewPosition)));
        float limb = pow(1.0 - facing, 5.0);
        vec3 haze = vec3(0.042, 0.17, 0.34) * limb * mix(0.12, 0.85, daylight);
        gl_FragColor = vec4(mix(night, day, daylight) + haze, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createAtmosphereMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uSunDirection: { value: sunDirection.clone() } },
    side: BackSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    vertexShader: sphereVertexShader,
    fragmentShader: `
      ${sphereLighting}

      void main() {
        // Keep the outward normal. The far face is depth-occluded inside the solid globe.
        vec3 normal = normalize(vNormal);
        vec3 toViewer = normalize(-vViewPosition);
        float facing = abs(dot(normal, toViewer));
        // Path length through the visible shell goes to zero at the outer edge.
        float rim = smoothstep(0.0, 0.14, facing) * (1.0 - smoothstep(0.20, 0.36, facing));
        float daylight = smoothstep(-0.25, 0.35, sunIncidence(normal));
        vec3 color = mix(vec3(0.018, 0.063, 0.18), vec3(0.065, 0.34, 0.74), daylight);
        gl_FragColor = vec4(color, rim * mix(0.24, 0.74, daylight));
        #include <colorspace_fragment>
      }
    `,
  });
}
