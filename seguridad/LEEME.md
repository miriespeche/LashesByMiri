# Seguridad de LASHSTUDIOBYMIRI — qué cambió y qué hay que hacer

## Qué problemas tenía

1. **El panel de administración se abría sin contraseña.** Cualquiera que escribiera
   `miriadmin` o tocara 5 veces el logo podía ver los turnos, borrarlos, cambiar el
   WhatsApp o el alias de transferencias (riesgo de estafa a clientas) y editar la página.
2. **La base de datos (Supabase) aceptaba cualquier cosa con la clave pública.** Esa
   clave está en la página (es normal), pero sin reglas de acceso cualquiera podía leer
   los nombres de todas las clientas, borrar turnos o cambiar la configuración usando
   herramientas externas, sin pasar por la página.
3. **`miri_data.json` tenía nombres de clientas** y está publicado en GitHub/la web.
4. Los textos guardados por el editor se mostraban sin limpiar (alguien con acceso a la
   base podía meter código en la página).

## Qué se arregló en la página (ya incluido en este cambio)

- El panel pide **email y contraseña** (Supabase Auth). Todo lo que guarda viaja con la
  sesión de Miri.
- El calendario público lee solo **qué horarios están ocupados**, sin nombres.
- Una reserva nunca pisa otra: si dos personas eligen el mismo horario a la vez, la
  segunda recibe el aviso "este turno acaba de ser reservado".
- Los textos e imágenes guardados se limpian antes de mostrarse, el número de WhatsApp
  solo acepta dígitos y cada página tiene una política de seguridad de contenido (CSP).
- `miri_data.json` ya no tiene nombres, y la copia de seguridad que se descarga desde el
  panel tampoco los incluye.

## Lo que falta hacer en Supabase (una sola vez, ~5 minutos)

> Hasta que no se haga esto, la base sigue abierta. La página nueva funciona igual
> antes y después de este paso.

1. **Publicar primero la versión nueva de la página** (unir esta rama a `main`).
2. En Supabase → **Authentication → Users → Add user → Create new user**: poner el email
   y una contraseña segura para Miri, y marcar **Auto Confirm User**.
3. En Supabase → **Authentication → Sign In / Providers** → desactivar
   **Allow new users to sign up** (así nadie más puede crearse una cuenta).
4. Abrir `seguridad/supabase-seguridad.sql`, cambiar `TU_EMAIL_DE_ADMIN` por el email del
   paso 2.
5. Supabase → **SQL Editor** → pegar todo el archivo → **Run**.
6. Entrar al panel desde la página con ese email y contraseña y comprobar que se ven los
   turnos con nombres.

Para agregar otra persona administradora: crearle el usuario (paso 2) y correr en el
SQL Editor `insert into public.admin_emails (email) values (lower('su@email.com'));`

## Bueno saber

- Los nombres que había en `miri_data.json` siguen en el **historial** de GitHub. Para
  borrarlos del todo hay que reescribir el historial del repositorio o hacerlo privado.
- Nmap y escáneres similares van a seguir mostrando puertos 80/443 abiertos: es normal
  en cualquier sitio web (los sirve GitHub Pages, no algo que se pueda cerrar desde acá).
- La clave `sb_publishable_…` que está en `script.js` es pública por diseño. Lo que la
  hace segura son las reglas del paso 5. **Nunca** pongas en la página la clave
  `service_role` / `sb_secret_…`.
- Cualquiera todavía puede crear turnos falsos desde la página (es una página de
  reservas abierta). Si pasa, se liberan desde el panel en **Turnos → Liberar**.
