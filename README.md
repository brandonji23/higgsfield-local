# Generador de video local con Higgsfield

1. Instala Node 20.6 o superior (`node -v`).
2. Crea tus credenciales en https://console.higgsfield.ai (Key ID y Key Secret).
3. Copia `.env.example` a `.env` y pega tus credenciales.
4. Ejecuta: `npm start`
5. Abre http://localhost:3000

Los videos que guardes quedan en `videos/` (los resultados en Higgsfield duran como mínimo 7 días).
Las credenciales viven solo en el servidor local; el navegador nunca las ve.
