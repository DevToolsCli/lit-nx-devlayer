---
name: ui-design-basics
description: >-
  Guía base de diseño UI sobrio, accesible y libre de apariencia genérica de IA
  ("slop") para interfaces web y componentes Lit. Combina ritmo de espaciado,
  rampas neutras Light/Dark, contraste WCAG, tipografía legible, iconografía
  consistente, copy directo y movimiento funcional. Úsala al diseñar, revisar o
  pulir pantallas, dashboards o componentes web.
---

# UI Design Basics

Skill condensada de diseño UI para construir interfaces limpias, deliberadas y accesibles sin caer en decoración genérica de IA.

## 1. Dirección antes de editar

Antes de tocar estilos, define 3 líneas concretas a partir del producto (evita palabras vacías como *moderno*, *limpio* o *premium*):

- **Producto:** qué hace y para quién, en una frase.
- **Carácter:** 2 o 3 adjetivos concretos (ej. *sobrio, técnico, preciso* o *cálido, editorial, directo*).
- **Foco visual:** el único elemento o sección que lleva el peso visual (ej. una tabla principal, un gráfico o una vista del producto). El resto del chrome se mantiene silencioso.

## 2. Espaciado y layout

- **Escala de 4px:** usa múltiplos de 4 (`4, 8, 12, 16, 20, 24, 32, 48, 64`). Elimina valores arbitrarios (`13px`, `11px`, `7px`).
- **Agrupación por proximidad:** menos espacio dentro de un grupo (`4–8px`) y más entre grupos o secciones (`16–32px`).
- **Alineación consistente:** elementos hermanos comparten altura y padding; iconos en una sola columna fija y cifras alineadas a la derecha.
- **Sin alturas fijas en texto:** evita `height` fijo en botones, badges o tarjetas; usa `min-block-size` y padding para tolerar zoom y espaciado de texto (WCAG 1.4.12).
- **Radios coherentes y anidados:** controles `4–8px`, tarjetas `8–14px`, paneles `12–16px`. En contenedores anidados: `radio interior = radio exterior - padding` (mínimo `4px`). No conviertas cada elemento en pill (`9999px`).

## 3. Color, Light/Dark y accesibilidad

- **Una rampa neutra + un solo acento:**
  - 3 roles de texto: `primary`, `secondary` y `muted`.
  - Un único color de acento reservado para la acción principal, selección activa o un dato clave.
  - Colores semánticos (éxito, advertencia, error) suavizados dentro de la paleta y siempre acompañados de texto o icono (nunca solo color, WCAG 1.4.1).
- **Contraste mínimo (WCAG):**
  - `4.5:1` para texto normal y texto sobre acento.
  - `3:1` para texto grande, iconos y bordes de controles interactivos (inputs, checkboxes, focus).
- **Profundidad sobria:**
  - En **tema oscuro**: jerarquía mediante pasos de superficie y bordes hairline (`1px`, 6–10% de opacidad), sin sombras pesadas ni brillos de color.
  - En **tema claro**: superficies limpias, hairlines discretos y sombras neutras muy suaves.
- **Light/Dark nativo:**
  - Declara `<meta name="color-scheme" content="light dark">` en HTML y `color-scheme: light dark` en `:root`.
  - Define tokens CSS reutilizables (via `light-dark()` o variables bajo `:root[data-theme="dark"]` / `@media (prefers-color-scheme: dark)`).
  - En componentes Lit (Shadow DOM), consume CSS custom properties desde `:host` para heredar el tema sin duplicar colores.
  - Respeta `@media (forced-colors: active)` manteniendo bordes/outlines reales y no dependiendo solo de sombras o fondos para delimitar controles.

## 4. Tipografía

- **Unidades y escala:** usa `rem` para tamaños de fuente y `line-height` sin unidad (`1.5` en cuerpo, `1.1–1.2` en títulos).
- **Jerarquía por tamaño y color, no por peso extremo:** usa pesos `400`, `500` y como máximo `600`. Evita encabezados `800–900` o texto con gradiente.
- **Legibilidad:**
  - Limita bloques de lectura a `60ch–75ch`.
  - Usa *sentence case* (evita etiquetas en MAYÚSCULAS con tracking ancho).
  - Nunca uses letter-spacing negativo en texto menor a `16px`.
  - Aplica `font-variant-numeric: tabular-nums` en tablas, métricas y contadores con un formato uniforme.
  - Usa `text-wrap: balance` en títulos cortos y `text-wrap: pretty` en párrafos largos (nunca en `*`).

## 5. Iconos y copy

- **Iconografía uniforme:** un solo set de iconos de línea (ej. Lucide), tamaño fijo (`16px` o `18px`), trazo `1.5`, heredando el color del texto (`currentColor`).
- **Cero emojis como UI:** reemplaza emojis en navegación, títulos, estados o botones por iconos de línea o texto simple.
- **Copy directo:**
  - Sin saludos genéricos (`¡Bienvenido de nuevo! 👋`), sin `!!`, sin adjetivos de hype (*revolucionario*, *mágico*, *supercharge*, *seamless*).
  - Etiquetas breves sin punto final (`Buscar`, no `Buscar cualquier cosa...`).
  - Las variaciones indican contra qué comparan (`+12% vs mes anterior`).
  - Elimina badges decorativos (`PRO`, `New ✨`, `Beta 🚀`) salvo que aporten información real, en cuyo caso van en texto discreto.

## 6. Movimiento

- **Funcional, no decorativo:** elimina animaciones infinitas en elementos estáticos (`animate-pulse`, brillos respirando, elementos flotantes) y evita `transition-all` o `hover:scale` en tarjetas.
- **Transiciones explícitas:** anima solo `color`, `background-color`, `border-color`, `opacity` y `transform` (nunca `width`, `height`, `top`, `left` o `margin`).
- **Curva y duración:** una curva `cubic-bezier(0.22, 1, 0.36, 1)` con `120–180ms` para feedback (hover/press) y `160–220ms` para menús/popovers.
- **Accesibilidad:** reduce o desactiva transiciones bajo `@media (prefers-reduced-motion: reduce)`.

## Qué evitar siempre ("slop")

- Gradientes violeta/azul en fondos, botones, tarjetas o texto.
- Sombras o glows de color (`box-shadow` neón), blobs borrosos o mallas brillantes de fondo.
- Tarjetas glassmorphism innecesarias con bordes iluminados.
- Botones o estados sin `:focus-visible` claro para navegación por teclado.
- Datos placeholder irreales (`123,456`, `[X]`, `Lorem ipsum`).

## Checklist rápido

- [ ] Espaciado en múltiplos de `4px` y hermanos con tamaños consistentes.
- [ ] Una rampa neutra (Light + Dark) y un solo color de acento con contraste ≥ `4.5:1`.
- [ ] Ningún estado depende solo del color y los controles tienen borde/contraste ≥ `3:1` + `:focus-visible`.
- [ ] Tipografía en `rem`, pesos `400–600`, *sentence case* y `tabular-nums` en números.
- [ ] Sin gradientes de tono, glows de color, emojis en UI ni animaciones en bucle.
- [ ] Copy específico, corto y sin signos de exclamación innecesarios.

---

*Atribución: sintetizada a partir de `unslop` de Damir Sokolovsky ([@heydamir](https://x.com/heydamir), CC BY 4.0), `modern-web-guidance` (Google Chrome, Apache-2.0) y `devtools-fluent-docs` (DevToolsCli).*
