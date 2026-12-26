#version 300 es
precision highp float;

/**
 * Halide Darkroom — Fullscreen Triangle Vertex Shader (全屏三角形顶点着色器)
 *
 * Uses gl_VertexID to emit a single oversized clip-space triangle covering [-1, 1]^2
 * without requiring any vertex buffer object (draw with an empty VAO + drawArrays(TRIANGLES, 0, 3)).
 *
 * Vertex IDs:
 *   0 -> NDC (-1, -1), UV (0, 0)
 *   1 -> NDC ( 3, -1), UV (2, 0)
 *   2 -> NDC (-1,  3), UV (0, 2)
 *
 * Coordinate Convention (全管线统一坐标约定):
 * - Offscreen FBOs (Pass 0..3 & Pass 4 tile readback) store image buffers top-down
 *   (uploaded with UNPACK_FLIP_Y_WEBGL = false). Row 0 is the TOP edge at gl_FragCoord.y = 0.5
 *   and vUv.y = 0.5 / H.
 * - Therefore, in every offscreen pass, full-image top-down pixel coordinates are:
 *     fullPx = uTileOriginPx + gl_FragCoord.xy
 * - Only when Pass 4 draws directly to the default canvas framebuffer (uFlipY == 1)
 *   does Pass 4 flip vUv.y and local gl_FragCoord.y for display orientation.
 */

out vec2 vUv;

void main() {
    vec2 pos = vec2(
        (gl_VertexID == 1) ? 3.0 : -1.0,
        (gl_VertexID == 2) ? 3.0 : -1.0
    );
    vUv = pos * 0.5 + 0.5;
    gl_Position = vec4(pos, 0.0, 1.0);
}
