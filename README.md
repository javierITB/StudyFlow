<div align="center">

# StudyFlexConnect (StudyFlow 2.0)

**Plataforma integral de lectura académica, redacción técnica, planificación adaptativa y colaboración en tiempo real.**

[![Live Demo](https://img.shields.io/badge/Producción-studyflexconnect.vercel.app-10b981?style=for-the-badge&logo=vercel&logoColor=white)](https://studyflexconnect.vercel.app)
[![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-7-646cff?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth_&_Sync-3ecf8e?style=for-the-badge&logo=supabase&logoColor=black)](https://supabase.com/)
[![Tests](https://img.shields.io/badge/Vitest-90_tests_passing-729b1b?style=for-the-badge&logo=vitest&logoColor=white)](#calidad-y-pruebas)

</div>

---

## Descripción General

**StudyFlexConnect** consolida en una única arquitectura *local-first* todo el ciclo de estudio e investigación universitaria: lectura de documentos multi-formato, toma de apuntes cognitivos, redacción académica paginada, planificación algorítmica de estudio, colaboración por carpetas y respaldo incremental deduplicado.

La aplicación opera de forma inmediata sin registro previo mediante **IndexedDB** y ofrece sincronización multi-dispositivo opcional sobre **Supabase** (PostgreSQL con *Row Level Security*, Storage privado y canales Realtime).

---

## Módulos Principales

| Módulo | Capacidades Técnicas |
| :--- | :--- |
| **Material y Visor** | Renderizado en cliente para `.pdf` (`pdfjs-dist`), `.docx` (`mammoth`) y `.pptx` (`jszip` + parser XML). Incluye modo libro de 1 o 2 hojas, pantalla inmersiva, notas adhesivas al margen, oclusiones de imagen y trazos a mano alzada (`pen`, `highlighter`, `eraser`) con soporte para lápiz óptico. |
| **Redacción y Trabajos** | Procesador de texto académico sobre **TipTap 3** con paginación automática (`Letter`, `Legal`, `A4`), vista de hojas en paralelo, índice lateral colapsable de títulos, importación inteligente de `.md`, `.docx`, `.pdf` y `.pptx`, tablas proporcionales, citas bibliográficas y exportación a `.docx`, `.pdf` y `.md`. |
| **Plantillas Comunitarias** | Catálogo público conectado a Supabase para publicar, buscar y calificar plantillas académicas con moderación administrativa. |
| **Pomodoro y Ruta Adaptativa** | Motor de planificación secuencial por *deadline* que agrupa lecturas cortas y recalibra bloques según la velocidad lectora real del usuario (*Pomodoro*, *Flowtime*, *Ultradian 90/20*, *Timeboxing* e *Interleaving*). |
| **Pizarra Kanban y Repaso** | Organización en 4 zonas (*Ideas*, *Preguntas*, *Resumen*, *Tareas*), formatos *Cornell*, técnica *Feynman*, repetición espaciada **FSRS** y exportación vectorial a PDF. |
| **Carpetas Compartidas** | Compartición de carpetas con amigos (`@usuario`) o mediante enlace (`?folderShare=`) con roles `collaborator` o `viewer`. Todo documento o redacción añadido a una carpeta compartida se sincroniza automáticamente en *Lectura* y *Redacción* mediante políticas RLS heredadas. |
| **Sistema de Backup y Versionamiento** | Motor deduplicado basado en **CAS (SHA-256)**, compresión **Gzip** (`CompressionStream`), **deltas incrementales por línea (LCS)** para redacciones/notas, referencias ligeras para binarios, poda inteligente, papelera recuperable de **30 días** y respaldo portátil `.sfbackup.json` verificado criptográficamente. |
| **Consola Administrativa Root** | Aplicación independiente (`admin.html`) con autenticación local multicapa (PIN + HMAC-SHA256 + bloqueo por inactividad), telemetría real de almacenamiento por usuario, moderación de plantillas comunitarias y buzón de sugerencias. |

---

## Stack Tecnológico

* **Frontend:** React 19, TypeScript 5.7, Vite 7, Tailwind CSS 3.4, Lucide Icons.
* **Editor y Documentos:** TipTap 3 (`@tiptap/react`), `pdfjs-dist`, `mammoth`, `jszip`, `docx`, `jspdf`.
* **Persistencia Local:** IndexedDB (`StudyFlow_Persistent_DB` v6) con almacenes deduplicados (`backup_blobs`, `entity_versions`, `backup_trash`).
* **Backend & Seguridad:** Supabase Auth, PostgreSQL con políticas RLS estrictas y funciones `SECURITY DEFINER`, Supabase Storage (`study-files`) y Supabase Realtime.
* **Pruebas y Calidad:** Vitest (19 suites, 90 pruebas unitarias) y compilación estricta TypeScript (`tsc -b`).

---

## Estructura del Repositorio

```text
StudyFlow/
├── admin.html                     # Punto de entrada de la consola administrativa root
├── vite.config.ts                 # Configuración Vite multi-página e inyección segura de variables
├── vercel.json                    # Configuración de reescritura SPA para despliegue
├── docs/
│   └── ARQUITECTURA.md            # Diagramas de arquitectura, flujo de datos y diseño técnico
├── supabase/
│   ├── schema.sql                 # Esquema base, triggers y políticas RLS
│   ├── migration_v2_collaboration.sql
│   ├── migration_v3_cognitive_suite.sql
│   ├── migration_v4_study_works.sql
│   ├── migration_v5_community_and_pdf_drawings.sql
│   ├── migration_v6_system_feedback.sql
│   └── migration_v7_backups_and_shared_folders.sql
└── src/
    ├── App.tsx                    # Orquestación principal, estado global y sincronización
    ├── admin.tsx                  # Raíz de la consola administrativa
    ├── components/
    │   ├── DocumentViewer.tsx     # Visor multi-formato, notas al margen y trazos PDF
    │   ├── DocumentSidebar.tsx    # Gestión de carpetas, archivos y carpetas compartidas
    │   ├── BackupCenterModal.tsx  # Historial de versiones, papelera y respaldo portátil
    │   ├── ShareFolderModal.tsx   # Compartición de carpetas por usuario o enlace
    │   ├── PomodoroAndPlanner.tsx # Temporizador y generador de rutas de estudio
    │   ├── KanbanBoard.tsx        # Pizarra cognitiva y exportación PDF
    │   ├── Navbar.tsx             # Barra superior responsiva (PC, iPad y móvil)
    │   ├── admin/                 # Vistas de telemetría, usuarios, plantillas y auditoría
    │   └── writer/                # Suite de redacción TipTap, índice, hojas paralelas y plantillas
    ├── lib/
    │   ├── backupEngine.ts        # Hashing SHA-256, compresión Gzip, deltas LCS y papelera
    │   ├── folderSharing.ts       # Servicio de carpetas compartidas (Lectura + Redacción)
    │   ├── collaboration.ts       # Amistades, enlaces compartidos y presencia Realtime
    │   ├── cloudSync.ts           # Sincronización bidireccional con Supabase
    │   ├── localDb.ts             # Capa tipada sobre IndexedDB
    │   ├── routePlanner.ts        # Motor algorítmico de planificación de estudio
    │   ├── markdownParser.ts      # Conversión Markdown a HTML académico y bloques ASCII
    │   ├── docxExport.ts          # Exportación profesional a DOCX, PDF y Markdown
    │   └── __tests__/             # Suite de pruebas unitarias en Vitest
    └── types/studyflow.ts         # Contratos de dominio TypeScript
```

---

## Instalación y Desarrollo Local

### Requisitos

* **Node.js 18+**
* **npm**

### Ejecución en Local

```bash
git clone https://github.com/javierITB/StudyFlow.git
cd StudyFlow
npm install
npm run dev
```

* Portal principal: `http://localhost:5180`
* Consola administrativa local (`npm run admin`): `http://localhost:5190/admin.html`

---

## Calidad y Pruebas

```bash
npm test          # Ejecuta las 19 suites unitarias en Vitest (90 pruebas)
npx tsc --noEmit  # Verificación estricta de tipos TypeScript
npm run build     # Compila los bundles de producción en dist/
```

---

## Despliegue y Configuración de Supabase

1. Crear un proyecto en **Supabase** y aplicar los scripts de la carpeta [`supabase/`](./supabase) en orden (`schema.sql` seguido de `migration_v2` hasta `migration_v7_backups_and_shared_folders.sql`).
2. Configurar las variables de entorno públicas en `.env.local` (desarrollo) o en **Vercel > Settings > Environment Variables** (producción):
   * `SUPABASE_URL` (o `VITE_SUPABASE_URL`)
   * `SUPABASE_PUBLISHABLE_KEY` (o `VITE_SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_ANON_KEY`)
3. En **Authentication > URL Configuration** de Supabase, autorizar `http://localhost:5180` y el dominio de producción.
4. Desplegar en **Vercel** con *Build Command* `npm run build` y *Output Directory* `dist`.

---

## Autor

**Vicente Torres** ([@javierITB](https://github.com/javierITB)) — `vicente.torresb@mail.udp.cl`
