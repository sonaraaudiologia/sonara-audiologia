import React, { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "./lib/supabase";

// ─── UTILS ────────────────────────────────────────────────────────────────────
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error("App crash:", error, info); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 40, fontFamily: "monospace", background: "#FEF2F2", minHeight: "100vh" }}>
          <h2 style={{ color: "#DC2626" }}>Error en la aplicación</h2>
          <pre style={{ background: "#fff", padding: 20, borderRadius: 8, overflow: "auto", fontSize: 12, color: "#991B1B" }}>
            {this.state.error.toString()}
            {" | "}
            {this.state.error.stack}
            {this.state.error.stack}
          </pre>
          <button onClick={() => this.setState({ error: null })} style={{ marginTop: 16, padding: "8px 20px", background: "#DC2626", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer" }}>
            Reintentar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function calcEdad(fechaNac) {
  if (!fechaNac) return null;
  try {
    const hoy = new Date();
    const nac = new Date(fechaNac + "T12:00:00");
    if (isNaN(nac.getTime())) return null;
    let edad = hoy.getFullYear() - nac.getFullYear();
    const m = hoy.getMonth() - nac.getMonth();
    if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) edad--;
    return edad >= 0 ? edad : null;
  } catch(e) { return null; }
}

function formatFecha(str) {
  if (!str) return "-";
  const [y, m, d] = str.split("-");
  return `${d}/${m}/${y}`;
}
function today() { return new Date().toISOString().split("T")[0]; }
// Fecha local (Argentina) en formato YYYY-MM-DD; today() usa UTC y después de las 21 hs devolvería el día siguiente
function hoyLocal() { return new Date().toLocaleDateString("en-CA"); }
// Texto de detalle de un audífono en la ficha: (año) · S/N · Retiro dd/mm/aaaa
function detalleAudifono(pac, lado) {
  const anio = pac[`audifono_${lado}_anio`], serie = pac[`audifono_${lado}_serie`], fecha = pac[`audifono_${lado}_fecha`];
  const partes = [];
  if (anio) partes.push(`(${anio})`);
  if (serie) partes.push(`S/N ${serie}`);
  if (fecha) partes.push(`Retiro ${formatFecha(fecha)}`);
  return partes.length ? " " + partes.join(" · ") : "";
}
function uid() { return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 11); }
// Normaliza texto para comparar ignorando tildes/diacríticos y mayúsculas (ej: "Garcia" === "García")
function normalizar(str) {
  return (str || "").toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
// Búsqueda por palabra clave en entradas de historia clínica (todas las palabras deben aparecer, sin acentos)
function coincideBusqHC(ev, q) {
  const t = normalizar(q || "").trim();
  if (!t) return true;
  const texto = normalizar([ev.tipo, ev.descripcion, ev.profesional, Array.isArray(ev.practicas) ? ev.practicas.join(" ") : "", ev.fecha, formatFecha(ev.fecha)].filter(Boolean).join(" "));
  return t.split(/\s+/).every(w => texto.includes(w));
}
function BuscadorHC({ value, onChange, total, visibles }) {
  return (
    <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
      <input style={{ ...inputStyle, paddingLeft: 30, paddingRight: value ? 28 : 10, fontSize: 13 }} value={value} onChange={e => onChange(e.target.value)} placeholder="🔍 Buscar en evoluciones..." />
      {value && <button onClick={() => onChange("")} title="Limpiar" style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#888", fontSize: 14 }}>×</button>}
      {value && <div style={{ fontSize: 11, color: "#888", marginTop: 3 }}>{visibles} de {total} entradas</div>}
    </div>
  );
}

// Compara el "Derivado por" de la ficha con el nombre de un derivador del catálogo.
// Ignora títulos (Dr., Dra., Lic., etc.), tildes, mayúsculas y orden de palabras, y
// coincide si todas las palabras del nombre más corto están en el otro
// (ej: "Dr. Pollizi" ↔ "Dr. Pollizi Bruno").
const TITULOS_DERIVANTE = ["dr", "dra", "lic", "lica", "prof", "fono", "flga", "flgo", "tm"];
function palabrasDerivante(str) {
  return normalizar(str).replace(/[^a-z0-9ñ\s]/g, " ").split(/\s+/).filter(w => w && !TITULOS_DERIVANTE.includes(w));
}
function coincideDerivante(textoFicha, nombreDerivador) {
  const a = palabrasDerivante(textoFicha), b = palabrasDerivante(nombreDerivador);
  if (!a.length || !b.length) return false;
  const [corto, largo] = a.length <= b.length ? [a, b] : [b, a];
  return corto.every(w => largo.includes(w));
}

// Lista centralizada de profesionales del consultorio. Agregar acá cualquier
// profesional nuevo para que aparezca automáticamente en agenda, disponibilidad,
// turnos, historia clínica y bloqueos.
const PROFESIONALES = [
  { key: "Lic. Cecilia Miatello", apellido: "Miatello", label: "Miatello", short: "CM", color: "#1a6b6b", bg: "#e0f4f4" },
  { key: "Lic. Graciela Valles",  apellido: "Valles",   label: "Valles",   short: "GV", color: "#4338CA", bg: "#EEF2FF" },
  { key: "Analía Paloma",         apellido: "Paloma",   label: "Paloma",   short: "AP", color: "#B45309", bg: "#FEF3C7" },
  // ocultoPorDefecto: arranca destildada en la agenda; cada usuario puede tildarla
  { key: "Lic. Carolina Abatte",  apellido: "Abatte",   label: "Abatte",   short: "CA", color: "#BE185D", bg: "#FCE7F3", ocultoPorDefecto: true },
];
function getLunes(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d.toISOString().split("T")[0];
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().split("T")[0];
}
function sumarMeses(fechaStr, meses) {
  const d = new Date(fechaStr + "T12:00:00");
  d.setMonth(d.getMonth() + meses);
  return d.toISOString().split("T")[0];
}

// ─── RECORDATORIOS REPETIDOS ──────────────────────────────────────────────────
// Frecuencias disponibles al agendar un recordatorio.
const FRECUENCIAS_REC = [
  { key: "",          label: "No se repite" },
  { key: "semanal",   label: "Cada semana" },
  { key: "quincenal", label: "Cada 2 semanas" },
  { key: "mensual",   label: "Cada mes" },
  { key: "anual",     label: "Cada año" },
];
const MAX_REPETICIONES_REC = 104;
// Suma meses sin "desbordar" (31/01 + 1 mes = 28/02 o 29/02, no 03/03).
function sumarMesesClamp(fechaStr, meses) {
  const [y, m, d] = fechaStr.split("-").map(Number);
  const total = (m - 1) + meses;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const ultimoDia = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, ultimoDia)).padStart(2, "0")}`;
}
// Devuelve todas las fechas de la serie (incluida la primera) entre fechaInicio y fechaHasta.
function fechasRepeticion(fechaInicio, frecuencia, fechaHasta) {
  if (!frecuencia || !fechaHasta || fechaHasta < fechaInicio) return [fechaInicio];
  const fechas = [];
  for (let i = 0; i < MAX_REPETICIONES_REC; i++) {
    const f = frecuencia === "semanal" ? addDays(fechaInicio, 7 * i)
      : frecuencia === "quincenal" ? addDays(fechaInicio, 14 * i)
      : frecuencia === "mensual" ? sumarMesesClamp(fechaInicio, i)
      : frecuencia === "anual" ? sumarMesesClamp(fechaInicio, 12 * i)
      : fechaInicio;
    if (f > fechaHasta) break;
    fechas.push(f);
    if (!["semanal", "quincenal", "mensual", "anual"].includes(frecuencia)) break;
  }
  return fechas;
}

// ─── SEGUIMIENTO POSVENTA ─────────────────────────────────────────────────────
// Recordatorios automáticos contados desde la fecha de retiro (entrega) del audífono.
// Para agregar/quitar un plazo, tocar solo esta lista.
const SEGUIMIENTO_POSVENTA = [
  { meses: 1,  etiqueta: "1 mes" },
  { meses: 6,  etiqueta: "6 meses" },
  { meses: 12, etiqueta: "1 año" },
];
const MENSAJES_POSVENTA = {
  "1 mes":   n => `Hola ${n} 👋 Te escribimos de Sonara Audiología. Ya pasó un mes desde que empezaste a usar tus audífonos y queríamos saber cómo te estás adaptando. ¿Cómo te sentís con ellos? Si notás algo que te moleste o querés hacer algún ajuste, avisanos y coordinamos un turno.`,
  "6 meses": n => `Hola ${n} 👋 Te escribimos de Sonara Audiología. Ya pasaron 6 meses desde que retiraste tus audífonos y queríamos saber cómo te está yendo. Es un buen momento para un control y limpieza de los equipos. ¿Te coordinamos un turno?`,
  "1 año":   n => `Hola ${n} 👋 Te escribimos de Sonara Audiología. ¡Se cumple un año desde que empezaste a usar tus audífonos! Te recomendamos hacer el control anual para revisar tu audición y el funcionamiento de los equipos. ¿Te coordinamos un turno?`,
};
// Link de wa.me para un recordatorio de posventa (solo abre WhatsApp con el texto listo).
function linkPosventaWhatsApp(rec, paciente) {
  if (rec?.tipo !== "posventa" || !paciente?.telefono) return null;
  const numero = limpiarTelefonoAR(paciente.telefono);
  if (!numero) return null;
  const etapa = SEGUIMIENTO_POSVENTA.find(s => (rec.titulo || "").startsWith(`Posventa ${s.etiqueta} ·`));
  const armar = MENSAJES_POSVENTA[etapa?.etiqueta] || MENSAJES_POSVENTA["1 mes"];
  return `https://wa.me/${numero}?text=${encodeURIComponent(armar(paciente.nombre || ""))}`;
}

// ─── WHATSAPP — recordatorio manual de turnos ─────────────────────────────────
// Limpia y normaliza un número de teléfono argentino al formato que espera wa.me
// (54 9 + código de área + número, sin el "15" local ni el "0" de larga distancia).
function limpiarTelefonoAR(tel) {
  if (!tel) return "";
  const original = String(tel).trim();
  if (!original) return "";
  // El "15" solo se quita cuando aparece como grupo separado en el texto original
  // (con espacio, guion, punto o paréntesis alrededor), tal como la gente lo escribe
  // cuando quiere indicar el viejo prefijo de celular. Si el número está todo junto
  // sin separadores, se lo deja tal cual: buscar "15" dentro de una tira de dígitos
  // ya unida es ambiguo y puede confundir un "1" o un "5" reales del número
  // (por ej. área "341" + local que empieza con "5" arma un falso "...1" + "5...").
  const grupos = original.split(/\D+/).filter(Boolean);
  let d;
  if (grupos.length > 1 && grupos.includes("15")) {
    d = grupos.filter(g => g !== "15").join("");
  } else {
    d = original.replace(/\D/g, "");
  }
  if (!d) return "";
  if (d.startsWith("0")) d = d.slice(1);
  if (d.startsWith("549")) return d;
  if (d.startsWith("54")) return "549" + d.slice(2);
  return "549" + d;
}

// Firma corta del turno para el link de confirmación. Se calcula con id + paciente +
// fecha + hora: si el turno se reprograma, el link viejo deja de ser válido (así el
// paciente no confirma un horario que ya cambió), y nadie puede armar a mano un link
// para otro turno cambiando el número de id.
function firmaTurno(t) {
  const str = `sonara|${t.id}|${t.paciente_id}|${t.fecha}|${(t.hora || "").slice(0, 5)}`;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
// Link a la página pública donde el paciente confirma o cancela su turno
function linkConfirmacionTurno(turno) {
  if (!turno?.id || !turno?.paciente_id) return "";
  return `${window.location.origin}/?turno=${encodeURIComponent(turno.id)}&k=${firmaTurno(turno)}`;
}

// Texto relativo para el recordatorio: "de hoy", "de mañana" o "del lunes" (etc.),
// según cuántos días faltan. Así un viernes el mensaje del turno del lunes dice
// "del lunes" y no "de mañana".
const NOMBRES_DIA_REC = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
function cuandoTurno(fechaTurno) {
  if (!fechaTurno) return "";
  const hoy = hoyLocal();
  if (fechaTurno === hoy) return "de hoy";
  if (fechaTurno === addDays(hoy, 1)) return "de mañana";
  return `del ${NOMBRES_DIA_REC[new Date(fechaTurno + "T12:00:00").getDay()]}`;
}
// Próximo día hábil para el panel de recordatorios: viernes, sábado y domingo
// saltan al lunes; el resto de los días, al día siguiente.
function proximoDiaHabil(fecha) {
  const dow = new Date(fecha + "T12:00:00").getDay();
  return addDays(fecha, dow === 5 ? 3 : dow === 6 ? 2 : 1);
}

// Arma el link de wa.me con el mensaje de recordatorio precargado (el usuario
// solo tiene que abrir el link y tocar "Enviar" — no se manda nada automáticamente).
function linkRecordatorioWhatsApp(turno, paciente) {
  if (!paciente?.telefono) return null;
  const numero = limpiarTelefonoAR(paciente.telefono);
  if (!numero) return null;
  const fecha = formatFecha(turno.fecha);
  const hora = turno.hora ? turno.hora.slice(0, 5) : "";
  const linkConf = linkConfirmacionTurno(turno);
  const cierre = linkConf
    ? `👉 Por favor confirmá o cancelá tu turno desde este link:\n${linkConf}`
    : `Ante cualquier inconveniente para asistir, por favor avisanos. ¡Te esperamos!`;
  const mensaje = `Hola ${paciente.nombre} 👋 Sonara Audiología te recuerda tu turno ${cuandoTurno(turno.fecha)} ${fecha}${hora ? ` a las ${hora} hs` : ""}.\n\nTe pedimos que llegues puntual, sin adelantarte más de 5-10 minutos, ya que el espacio es reducido y podría haber otro paciente en curso. Te esperamos en Ituzaingó 1934 Of. 1.\n\n${cierre}`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`;
}

// Arma el link de wa.me con el saludo de cumpleaños precargado (mismo esquema que
// el recordatorio: solo abre WhatsApp con el texto listo, no envía nada solo).
function linkSaludoCumpleWhatsApp(paciente) {
  if (!paciente?.telefono) return null;
  const numero = limpiarTelefonoAR(paciente.telefono);
  if (!numero) return null;
  const mensaje = `¡Feliz cumpleaños, ${paciente.nombre}! 🎂🎉\n\nDesde Sonara Audiología te deseamos un día hermoso, para disfrutar junto a las voces y los sonidos que más querés.\n\n¡Un abrazo grande de todo el equipo! 💙`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}`;
}
function nombreDia(dateStr) {
  return ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"][new Date(dateStr + "T12:00:00").getDay()];
}
function numDia(dateStr) { return parseInt(dateStr.split("-")[2], 10); }
function mesCorto(dateStr) {
  const m = parseInt(dateStr.split("-")[1], 10) - 1;
  return ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"][m];
}

// ─── ETIQUETAS ────────────────────────────────────────────────────────────────
const ETIQUETAS_DEFAULT = [
  { id: "ministerio",    label: "Ministerio",       color: "#1D4ED8", bg: "#DBEAFE" },
  { id: "oticon",        label: "Usuario Oticon",   color: "#065F46", bg: "#D1FAE5" },
  { id: "particular",   label: "Particular",        color: "#6B21A8", bg: "#F3E8FF" },
  { id: "derivacion",   label: "Con derivación",    color: "#92400E", bg: "#FEF3C7" },
];

function EtiquetaBadge({ etiqueta }) {
  return (
    <span style={{
      background: etiqueta.bg, color: etiqueta.color,
      borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700,
      border: `1px solid ${etiqueta.color}22`, display: "inline-block"
    }}>{etiqueta.label}</span>
  );
}

function SelectorEtiquetas({ seleccionadas = [], onChange }) {
  const [etiquetasCustom, setEtiquetasCustom] = useState(() => {
    try { return JSON.parse(localStorage.getItem("etiquetas_custom") || "[]"); } catch { return []; }
  });
  const [nuevaEtiqueta, setNuevaEtiqueta] = useState("");
  const [mostrarAgregar, setMostrarAgregar] = useState(false);

  const todasEtiquetas = [...ETIQUETAS_DEFAULT, ...etiquetasCustom];

  function toggleEtiqueta(id) {
    const ya = seleccionadas.includes(id);
    onChange(ya ? seleccionadas.filter(e => e !== id) : [...seleccionadas, id]);
  }

  function agregarCustom() {
    const label = nuevaEtiqueta.trim();
    if (!label) return;
    const id = "custom_" + uid();
    const colores = [
      { color: "#991B1B", bg: "#FEE2E2" }, { color: "#1E40AF", bg: "#DBEAFE" },
      { color: "#065F46", bg: "#D1FAE5" }, { color: "#4C1D95", bg: "#EDE9FE" },
      { color: "#92400E", bg: "#FEF3C7" }, { color: "#0369A1", bg: "#E0F2FE" },
    ];
    const c = colores[etiquetasCustom.length % colores.length];
    const nueva = { id, label, ...c };
    const actualizadas = [...etiquetasCustom, nueva];
    setEtiquetasCustom(actualizadas);
    localStorage.setItem("etiquetas_custom", JSON.stringify(actualizadas));
    onChange([...seleccionadas, id]);
    setNuevaEtiqueta("");
    setMostrarAgregar(false);
  }

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {todasEtiquetas.map(e => {
          const activa = seleccionadas.includes(e.id);
          return (
            <button type="button" key={e.id} onClick={() => toggleEtiqueta(e.id)} style={{
              background: activa ? e.bg : "#F3F4F6",
              color: activa ? e.color : "#6B7280",
              border: activa ? `1.5px solid ${e.color}44` : "1.5px solid #E5E7EB",
              borderRadius: 20, padding: "4px 12px", fontSize: 12, fontWeight: activa ? 700 : 500,
              cursor: "pointer", transition: "all 0.15s"
            }}>{activa ? "✓ " : ""}{e.label}</button>
          );
        })}
        <button type="button" onClick={() => setMostrarAgregar(!mostrarAgregar)} style={{
          background: "transparent", color: "#6366F1", border: "1.5px dashed #6366F1",
          borderRadius: 20, padding: "4px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer"
        }}>+ Nueva etiqueta</button>
      </div>
      {mostrarAgregar && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
          <input
            style={{ ...inputStyle, flex: 1 }}
            placeholder="Nombre de la etiqueta..."
            value={nuevaEtiqueta}
            onChange={e => setNuevaEtiqueta(e.target.value)}
            onKeyDown={e => e.key === "Enter" && agregarCustom()}
          />
          <button type="button" onClick={agregarCustom} style={{ ...btnPrimary, padding: "8px 14px", fontSize: 13 }}>Agregar</button>
          <button type="button" onClick={() => setMostrarAgregar(false)} style={{ ...btnSecondary, padding: "8px 10px", fontSize: 13 }}>✕</button>
        </div>
      )}
    </div>
  );
}

function getEtiquetaInfo(id) {
  try {
    const custom = JSON.parse(localStorage.getItem("etiquetas_custom") || "[]");
    return [...ETIQUETAS_DEFAULT, ...custom].find(e => e.id === id);
  } catch { return null; }
}

// ─── SELECTOR DERIVADO POR ────────────────────────────────────────────────────
function DerivadoPorSelector({ value, onChange }) {
  const [profesionales, setProfesionales] = useState([]);

  useEffect(() => {
    supabase.from("profesionales_externos").select("id,nombre,especialidad").order("nombre")
      .then(({ data }) => { if (data) setProfesionales(data); });
  }, []);
  const [mostrarNuevo, setMostrarNuevo] = useState(false);
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevaEsp, setNuevaEsp] = useState("");

  async function agregarYSeleccionar() {
    if (!nuevoNombre.trim()) return;
    const { data: row } = await supabase.from("profesionales_externos")
      .insert({ nombre: nuevoNombre.trim(), especialidad: nuevaEsp.trim(), seguimiento: [] })
      .select().single();
    if (row) setProfesionales(p => [...p, row]);
    onChange(nuevoNombre.trim());
    setMostrarNuevo(false);
    setNuevoNombre("");
    setNuevaEsp("");
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <select style={{ ...selectStyle, flex: 1 }} value={value} onChange={e => onChange(e.target.value)}>
          <option value="">— Sin derivación —</option>
          {profesionales.map(p => (
            <option key={p.id} value={p.nombre}>{p.nombre}{p.especialidad ? ` · ${p.especialidad}` : ""}</option>
          ))}
        </select>
        <button type="button" onClick={() => setMostrarNuevo(!mostrarNuevo)} style={{
          background: "#EEF2FF", color: "#4338CA", border: "1.5px solid #C7D2FE",
          borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap"
        }}>+ Nuevo</button>
      </div>
      {mostrarNuevo && (
        <div style={{ marginTop: 8, background: "#F8FAFC", border: "1.5px solid #E5E7EB", borderRadius: 8, padding: "12px" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#4338CA", marginBottom: 8 }}>Agregar nuevo profesional derivante</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
            <div>
              <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Nombre *</label>
              <input style={inputStyle} value={nuevoNombre} onChange={e => setNuevoNombre(e.target.value)} placeholder="Dr. Juan Pérez" onKeyDown={e => e.key === "Enter" && agregarYSeleccionar()} />
            </div>
            <div>
              <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Especialidad</label>
              <input style={inputStyle} value={nuevaEsp} onChange={e => setNuevaEsp(e.target.value)} placeholder="Médico clínico..." />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={agregarYSeleccionar} style={{ ...btnPrimary, padding: "7px 14px", fontSize: 12 }}>Agregar y seleccionar</button>
            <button type="button" onClick={() => setMostrarNuevo(false)} style={{ ...btnSecondary, padding: "7px 12px", fontSize: 12 }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── ETIQUETAS INLINE (sin componente externo, sin closures) ─────────────────
function EtiquetasInline({ seleccionadas, onChange }) {
  const [custom, setCustom] = useState(() => {
    try { return JSON.parse(localStorage.getItem("etiquetas_custom") || "[]"); } catch { return []; }
  });
  const [nueva, setNueva] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const todas = [...ETIQUETAS_DEFAULT, ...custom];

  function toggle(id) {
    const ya = seleccionadas.includes(id);
    const resultado = ya ? seleccionadas.filter(e => e !== id) : [...seleccionadas, id];
    onChange(resultado);
  }

  function agregarCustom() {
    const label = nueva.trim();
    if (!label) return;
    const id = "custom_" + Date.now();
    const cols = [
      { color: "#991B1B", bg: "#FEE2E2" }, { color: "#1E40AF", bg: "#DBEAFE" },
      { color: "#065F46", bg: "#D1FAE5" }, { color: "#4C1D95", bg: "#EDE9FE" },
      { color: "#92400E", bg: "#FEF3C7" }, { color: "#0369A1", bg: "#E0F2FE" },
    ];
    const c = cols[custom.length % cols.length];
    const nuevaEt = { id, label, ...c };
    const actualizadas = [...custom, nuevaEt];
    setCustom(actualizadas);
    localStorage.setItem("etiquetas_custom", JSON.stringify(actualizadas));
    onChange([...seleccionadas, id]);
    setNueva("");
    setMostrar(false);
  }

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {todas.map(e => {
          const activa = seleccionadas.includes(e.id);
          return (
            <button type="button" key={e.id} onClick={() => toggle(e.id)} style={{
              background: activa ? e.bg : "#F3F4F6", color: activa ? e.color : "#6B7280",
              border: activa ? `1.5px solid ${e.color}44` : "1.5px solid #E5E7EB",
              borderRadius: 20, padding: "4px 12px", fontSize: 12,
              fontWeight: activa ? 700 : 500, cursor: "pointer"
            }}>{activa ? "✓ " : ""}{e.label}</button>
          );
        })}
        <button type="button" onClick={() => setMostrar(!mostrar)} style={{
          background: "transparent", color: "#6366F1", border: "1.5px dashed #6366F1",
          borderRadius: 20, padding: "4px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer"
        }}>+ Nueva</button>
      </div>
      {mostrar && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input style={{ ...inputStyle, flex: 1 }} placeholder="Nombre de la etiqueta..."
            value={nueva} onChange={e => setNueva(e.target.value)}
            onKeyDown={e => e.key === "Enter" && agregarCustom()} />
          <button type="button" onClick={agregarCustom} style={{ ...btnPrimary, padding: "8px 14px", fontSize: 13 }}>Agregar</button>
          <button type="button" onClick={() => setMostrar(false)} style={{ ...btnSecondary, padding: "8px 10px", fontSize: 13 }}>✕</button>
        </div>
      )}
    </div>
  );
}


// ─── COLOR POR MOTIVO ──────────────────────────────────────────────────────────
function colorPorMotivo(practicas, motivo) {
  const texto = (Array.isArray(practicas) && practicas.length > 0 ? practicas.join(" ") : motivo || "").toLowerCase();
  if (texto.includes("selección") || texto.includes("seleccion") || texto.includes("entrega de audíf") || texto.includes("entrega de audif") || texto.includes("asesoramiento")) {
    return { bg: "#EDE9FE", border: "#A78BFA", text: "#5B21B6", label: "Selección/Entrega" };
  }
  if (texto.includes("calibración de ic") || texto.includes("calibracion de ic") || texto.includes("encendido de ic") || texto.includes("rendimiento de ic") || texto.includes("rendimiento de ota")) {
    return { bg: "#D1FAE5", border: "#34D399", text: "#065F46", label: "IC/OTA" };
  }
  if (texto.includes("reunión") || texto.includes("reunion") || texto.includes("visita")) {
    return { bg: "#FEF3C7", border: "#FCD34D", text: "#92400E", label: "Reunión/Visita" };
  }
  // Default: todos los demás
  return { bg: "#DBEAFE", border: "#93C5FD", text: "#1E40AF", label: "Consulta" };
}

function horaAMin(h) {
  if (!h) return 0;
  const [hh, mm] = (h.slice(0,5)).split(":").map(Number);
  return hh * 60 + mm;
}

// Devuelve las franjas horarias de una config de disponibilidad/excepción.
// Compatible con el formato viejo (horaDesde/horaHasta sueltos) y el nuevo (array `franjas`).
function franjasDeConf(conf) {
  if (!conf) return [];
  if (Array.isArray(conf.franjas) && conf.franjas.length > 0) return conf.franjas;
  return [{ horaDesde: conf.horaDesde || "08:00", horaHasta: conf.horaHasta || "18:00" }];
}


// ─── TIPOS DE ENTRADA DE AGENDA ───────────────────────────────────────────────
const TIPOS_ENTRADA = {
  turno:        { label: "Turno paciente",        color: "#1a6b6b", bg: "#e0f4f4", emoji: "👤" },
  recordatorio: { label: "Recordatorio",          color: "#6B7280", bg: "#F3F4F6", emoji: "🔔" },
  visita:       { label: "Visita / Reunión",      color: "#92400E", bg: "#FEF3C7", emoji: "🤝" },
  bloqueo:      { label: "Bloqueo de agenda",     color: "#991B1B", bg: "#FEE2E2", emoji: "🔒" },
};

const COLORES_PRESET = [
  "#1a6b6b","#4338CA","#065F46","#92400E","#991B1B",
  "#1D4ED8","#6D28D9","#0369A1","#B45309","#374151",
];

// ─── ESTILOS ──────────────────────────────────────────────────────────────────
const inputStyle = { width: "100%", padding: "8px 12px", borderRadius: 8, border: "1.5px solid #E5E7EB", fontSize: 14, outline: "none", boxSizing: "border-box", background: "#FAFAFA" };
const selectStyle = { ...inputStyle };
const btnPrimary = { background: "linear-gradient(135deg, #1a6b6b, #145555)", color: "#fff", border: "none", borderRadius: 8, padding: "10px 22px", fontSize: 14, fontWeight: 600, cursor: "pointer" };
const btnSecondary = { background: "#F3F4F6", color: "#374151", border: "none", borderRadius: 8, padding: "10px 22px", fontSize: 14, fontWeight: 600, cursor: "pointer" };

const COLORES_ESTADO = {
  pendiente:   { bg: "#FEF3C7", color: "#92400E", label: "Pendiente" },
  confirmado:  { bg: "#D1FAE5", color: "#065F46", label: "Confirmado" },
  cancelado:   { bg: "#FEE2E2", color: "#991B1B", label: "Cancelado" },
  suspendido:  { bg: "#FEE2E2", color: "#991B1B", label: "Suspendido" },
  realizado:   { bg: "#E0F2FE", color: "#075985", label: "Realizado" },
  ausente:     { bg: "#F3F4F6", color: "#4B5563", label: "Ausente" },
};
const ESTADOS_OCULTOS = ["cancelado", "suspendido"]; // no aparecen en agenda

// Lista de precios (planilla "Precios INSUMOS" → hoja Servicios/Insumos). precio = SONARA, especial = PAMI/Ministerio/Hospitales.
// Para actualizar precios, editar solo los números de esta lista.
const PRECIOS_INSUMOS = [
  // Insumos
  { nombre: "Pilas", precio: 12000 },
  { nombre: "Spaguettis", precio: 10000 },
  { nombre: "Spaguetti + servicio de cambio", precio: 15000 },
  { nombre: "Free tube", precio: 20000 },
  { nombre: "Domo", precio: 7000 },
  { nombre: "Free tube + domo", precio: 25000 },
  { nombre: "Codos", precio: 20000 },
  { nombre: "Sujetador", precio: 10000 },
  { nombre: "Deshumidificador", precio: 15000 },
  { nombre: "Tester de pilas", precio: 10000 },
  { nombre: "Rueda de filtro (x6)", precio: 35000 },
  { nombre: "Cambio de filtro (x1)", precio: 10000 },
  { nombre: "Molde rígido", precio: 60000, especial: 75000 },
  { nombre: "Molde silicona", precio: 65000, especial: 80000 },
  { nombre: "Molde RIC", precio: 65000 },
  { nombre: "Speaker", precio: 180000 },
  { nombre: "Tapones auditivos", precio: null },
  // Servicios técnicos
  { nombre: "Cambio pulsador de volumen", precio: 20000 },
  { nombre: "Cambio portapilas", precio: 25000 },
  { nombre: "Limpieza", precio: 40000 },
  { nombre: "Cambio de pila de litio", precio: 80000 },
  { nombre: "Reparación (costo + 75%)", precio: null },
  // Prácticas
  { nombre: "Consulta", precio: 45000, especial: 35000 },
  { nombre: "Audiometría", precio: 50000, especial: 40000 },
  { nombre: "Audio + logo", precio: 70000, especial: 50000 },
  { nombre: "Acufenometría y pruebas supraliminares", precio: 40000 },
  { nombre: "Audiometría por el juego", precio: 80000 },
  { nombre: "Calibración OTA", precio: 80000, especial: 60000 },
  { nombre: "Calibración (audífono comprado afuera, u$s 200)", precio: null },
  { nombre: "Calibración osteo", precio: 100000 },
  { nombre: "Calibración IC", precio: 120000, especial: 90000 },
  { nombre: "Calibración IC bilateral", precio: 160000, especial: 120000 },
  { nombre: "Encendido IC", precio: 250000 },
  { nombre: "Rendimiento OTA / evaluación habla", precio: 80000 },
  { nombre: "Asesoría / supervisión a profesionales", precio: 100000 },
  { nombre: "Otro", precio: null },
];
const INSUMOS_LISTA = PRECIOS_INSUMOS.map(i => i.nombre);
function precioInsumo(nombre, especial = false) {
  const it = PRECIOS_INSUMOS.find(i => i.nombre === nombre);
  if (!it) return "";
  const p = especial && it.especial != null ? it.especial : it.precio;
  return p != null ? String(p) : "";
}
// "especial" se mantiene entre ítems para no tener que tildarlo de nuevo en cada uno
const insumoVacio = (especial = false) => ({ nombre: "Pilas", cantidad: 1, precio: precioInsumo("Pilas", especial), especial });


const FORM_TURNO_VACIO = { paciente_id: "", fecha: today(), hora: "09:00", hora_fin: "09:30", motivo: "", practicas: [], profesional: "", estado: "pendiente", notas: "" };

const DURACION_MOTIVO = { "Selección de audífonos": 60, "Asesoramiento comercial": 60, "Calibración de IC": 60, "Encendido de IC": 60 };
function calcularHoraFin(horaInicio, motivo) {
  if (!horaInicio) return "";
  const mins = DURACION_MOTIVO[motivo] !== undefined ? DURACION_MOTIVO[motivo] : 30;
  const [h, m] = horaInicio.split(":").map(Number);
  const total = h * 60 + m + mins;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}


const PRACTICAS_LISTA = [
  "Audiometría",
  "Audiometría y logoaudiometría",
  "Audiometría por juego",
  "Calibración de audífono",
  "Calibración de IC",
  "Encendido de IC",
  "Rendimiento de IC",
  "Rendimiento de OTA",
  "Toma de impresión para molde",
  "Entrega de Molde",
  "Selección de audífonos",
  "Entrega de audífonos",
  "Asesoramiento comercial",
  "Control",
  "Reparación",
  "Cambio de spaguetti",
  "Contacto telefónico / WhatsApp",
  "Seña/compra de audífono",
  "Compra de insumos",
  "Reunión con profesional / Visita",
  "Otro",
];

function Badge({ estado }) {
  const c = COLORES_ESTADO[estado];
  if (!c) return null;
  return (
    <span style={{ background: c.bg, color: c.color, borderRadius: 20, padding: "2px 9px", fontSize: 11, fontWeight: 700, display: "inline-block" }}>
      {c.label}
    </span>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.45)", zIndex: 900, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 580, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.25)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 22px 14px", borderBottom: "1.5px solid #F0F0F0", position: "sticky", top: 0, background: "#fff", zIndex: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "#1a1a2e" }}>{title}</h2>
          <button onClick={onClose} style={{ background: "#F3F4F6", border: "none", borderRadius: 8, width: 32, height: 32, fontSize: 17, cursor: "pointer", color: "#555", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
        </div>
        <div style={{ padding: "18px 22px 22px" }}>{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      {label && <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#555", marginBottom: 5, textTransform: "none" }}>{label}</label>}
      {children}
    </div>
  );
}

// ── Adjuntos de la Historia Clínica (PDF y fotos) ─────────────────────────────
// Los archivos viven en Supabase Storage (bucket privado "historia-clinica"), en la carpeta
// del paciente. Cada evolución guarda solo la referencia en `adjuntos`:
//   [{ id, path, nombre, tipo, tamano }]
// Se abren con links firmados que vencen a los 5 minutos (nunca hay un link público fijo).
const BUCKET_HC = "historia-clinica";
const MAX_MB_ADJUNTO = 10;

function nombreSeguroArchivo(nombre) {
  return (nombre || "archivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
}

function esAdjuntoValido(file) {
  return file.type === "application/pdf" || (file.type || "").startsWith("image/") || /\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name || "");
}

async function subirAdjuntosHC(pacienteId, files) {
  const subidos = [];
  const errores = [];
  for (const file of files) {
    if (!esAdjuntoValido(file)) { errores.push(`${file.name}: solo se admiten PDF o fotos`); continue; }
    if (file.size > MAX_MB_ADJUNTO * 1024 * 1024) { errores.push(`${file.name}: supera los ${MAX_MB_ADJUNTO} MB`); continue; }
    const id = uid();
    const path = `${pacienteId || "sin-paciente"}/${id}-${nombreSeguroArchivo(file.name)}`;
    const { error } = await supabase.storage.from(BUCKET_HC).upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (error) { console.error("Error subiendo adjunto:", error); errores.push(`${file.name}: ${error.message || "no se pudo subir"}`); continue; }
    subidos.push({ id, path, nombre: file.name, tipo: file.type || "", tamano: file.size });
  }
  if (errores.length) alert("⚠️ Algunos archivos no se adjuntaron:\n\n" + errores.join("\n"));
  return subidos;
}

async function borrarAdjuntosHC(adjuntos) {
  const paths = (Array.isArray(adjuntos) ? adjuntos : []).map(a => a && a.path).filter(Boolean);
  if (paths.length === 0) return;
  const { error } = await supabase.storage.from(BUCKET_HC).remove(paths);
  if (error) console.error("Error borrando adjuntos:", error);
}

async function abrirAdjuntoHC(adj) {
  // Abrimos la pestaña en el mismo click (si no, el navegador la bloquea como popup)
  const win = window.open("", "_blank");
  const { data: firmado, error } = await supabase.storage.from(BUCKET_HC).createSignedUrl(adj.path, 300);
  if (error || !firmado?.signedUrl) {
    if (win) win.close();
    return alert("⚠️ No se pudo abrir el archivo." + (error?.message ? `\n${error.message}` : ""));
  }
  if (win) win.location.href = firmado.signedUrl; else window.location.href = firmado.signedUrl;
}

function iconoAdjunto(adj) {
  const esPdf = (adj.tipo || "").includes("pdf") || /\.pdf$/i.test(adj.nombre || "");
  return esPdf ? "📄" : "🖼️";
}

function ChipAdjunto({ adj, onQuitar }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "#fff", border: "1px solid #D1D5DB", borderRadius: 14, padding: "3px 8px 3px 9px", fontSize: 12, maxWidth: 240 }}>
      <button type="button" onClick={() => abrirAdjuntoHC(adj)} title="Abrir"
        style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "#1a6b6b", fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {iconoAdjunto(adj)} {adj.nombre}
      </button>
      {onQuitar && (
        <button type="button" onClick={onQuitar} title="Quitar"
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "#DC2626", fontSize: 14, lineHeight: 1 }}>×</button>
      )}
    </span>
  );
}

// Solo lectura: chips de los adjuntos de una evolución
function AdjuntosHC({ adjuntos }) {
  const lista = Array.isArray(adjuntos) ? adjuntos : [];
  if (lista.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
      {lista.map(a => <ChipAdjunto key={a.id || a.path} adj={a} />)}
    </div>
  );
}

// Editable: botón para adjuntar (sube en el momento) + chips con × para quitar.
// Quitar solo saca el archivo de la lista; se borra del almacenamiento al guardar la evolución.
function SelectorAdjuntosHC({ pacienteId, adjuntos, onChange, onSubiendoChange }) {
  const [subiendo, setSubiendo] = useState(false);
  const inputRef = useRef(null);
  const lista = Array.isArray(adjuntos) ? adjuntos : [];
  async function elegir(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;
    setSubiendo(true); if (onSubiendoChange) onSubiendoChange(true);
    try {
      const nuevos = await subirAdjuntosHC(pacienteId, files);
      if (nuevos.length) onChange([...lista, ...nuevos]);
    } finally { setSubiendo(false); if (onSubiendoChange) onSubiendoChange(false); }
  }
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        {lista.map(a => <ChipAdjunto key={a.id || a.path} adj={a} onQuitar={() => onChange(lista.filter(x => (x.id || x.path) !== (a.id || a.path)))} />)}
        <button type="button" onClick={() => inputRef.current && inputRef.current.click()} disabled={subiendo}
          style={{ background: "#EEF2FF", color: "#4338CA", border: "1.5px dashed #A5B4FC", borderRadius: 14, padding: "4px 12px", fontSize: 12, fontWeight: 700, cursor: subiendo ? "wait" : "pointer" }}>
          {subiendo ? "⏳ Subiendo..." : "📎 Adjuntar PDF / foto"}
        </button>
      </div>
      <input ref={inputRef} type="file" multiple accept="application/pdf,image/*" onChange={elegir} style={{ display: "none" }} />
    </div>
  );
}

// Selector de paciente con buscador (reemplaza al <select> nativo, que en Chrome/Windows
// se dibuja en blanco con listas largas). value = id del paciente o "" ; onChange recibe el id o "".
function SelectorPaciente({ pacientes, value, onChange, placeholder = "Seleccionar...", style }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [idx, setIdx] = useState(0);
  const [pos, setPos] = useState(null);
  const inputRef = useRef(null);
  const lista = pacientes || [];
  const seleccionado = lista.find(p => String(p.id) === String(value));
  const nombreDe = p => `${p.apellido || ""}, ${p.nombre || ""}`;

  const q = normalizar(texto).trim();
  const filtrados = (q
    ? lista.filter(p => { const n = normalizar(`${p.apellido} ${p.nombre} ${p.nombre} ${p.apellido} ${p.dni || ""}`); return q.split(/\s+/).every(t => n.includes(t)); })
    : lista
  ).slice(0, 60);
  const opciones = [{ id: "", _vacio: true }, ...filtrados];

  function medir() {
    const r = inputRef.current?.getBoundingClientRect();
    if (!r) return;
    const abajo = window.innerHeight - r.bottom;
    const alto = Math.min(260, Math.max(abajo, r.top) - 12);
    setPos(abajo >= 180 || abajo >= r.top
      ? { left: r.left, top: r.bottom + 4, width: r.width, maxHeight: alto }
      : { left: r.left, bottom: window.innerHeight - r.top + 4, width: r.width, maxHeight: alto });
  }

  useEffect(() => {
    if (!abierto) return;
    medir();
    const h = () => medir();
    window.addEventListener("scroll", h, true);
    window.addEventListener("resize", h);
    return () => { window.removeEventListener("scroll", h, true); window.removeEventListener("resize", h); };
  }, [abierto]);

  function abrir() { setTexto(""); setIdx(0); setAbierto(true); }
  function elegir(op) { onChange(op._vacio ? "" : op.id); setAbierto(false); setTexto(""); inputRef.current?.blur(); }

  function onKeyDown(e) {
    if (!abierto && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); abrir(); return; }
    if (!abierto) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setIdx(i => Math.min(i + 1, opciones.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx(i => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (opciones[idx]) elegir(opciones[idx]); }
    else if (e.key === "Escape") { e.preventDefault(); setAbierto(false); setTexto(""); }
  }

  return (
    <div style={{ position: "relative", width: "100%", ...(style?.maxWidth ? { maxWidth: style.maxWidth } : {}) }}>
      <input
        ref={inputRef}
        style={{ ...selectStyle, ...style, maxWidth: "100%", paddingRight: 30, cursor: "pointer" }}
        value={abierto ? texto : (seleccionado ? nombreDe(seleccionado) : "")}
        placeholder={abierto ? "🔍 Escribí apellido, nombre o DNI..." : placeholder}
        onFocus={abrir}
        onClick={() => { if (!abierto) abrir(); }}
        onChange={e => { setTexto(e.target.value); setIdx(e.target.value ? 1 : 0); if (!abierto) setAbierto(true); }}
        onBlur={() => setTimeout(() => { setAbierto(false); setTexto(""); }, 150)}
        onKeyDown={onKeyDown}
      />
      <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 10, color: "#888", pointerEvents: "none" }}>▼</span>
      {abierto && pos && (
        <div style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight, overflowY: "auto", background: "#fff", border: "1.5px solid #E5E7EB", borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,0.15)", zIndex: 2000 }}>
          {opciones.map((op, i) => (
            <div key={op._vacio ? "__vacio" : op.id}
              onMouseDown={e => { e.preventDefault(); elegir(op); }}
              onMouseEnter={() => setIdx(i)}
              style={{ padding: "7px 12px", fontSize: 14, cursor: "pointer", color: op._vacio ? "#888" : "#1a1a2e", fontStyle: op._vacio ? "italic" : "normal", background: i === idx ? "#E6F2F2" : (String(op.id) === String(value) && !op._vacio ? "#F3F4F6" : "#fff"), fontWeight: String(op.id) === String(value) && !op._vacio ? 700 : 400 }}>
              {op._vacio ? placeholder : nombreDe(op)}
            </div>
          ))}
          {filtrados.length === 0 && <div style={{ padding: "8px 12px", fontSize: 13, color: "#aaa" }}>Sin resultados</div>}
          {q === "" && lista.length > 60 && <div style={{ padding: "6px 12px", fontSize: 11, color: "#aaa", borderTop: "1px solid #F0F0F0" }}>Mostrando 60 de {lista.length} — escribí para buscar</div>}
        </div>
      )}
    </div>
  );
}

// ─── OBRA SOCIAL: separar combinadas + selector desplegable ──────────────────
// "IAPOS y OSDE", "OSDE e IAPOS", "IAPOS, OSDE", "IAPOS/OSDE", "IAPOS + OSDE", "PAMI o Británica", "IAPOS-PAMI-UNIVERSIDAD" → separadas.
// OS_CON_GUION: nombres que llevan guion propio y NO se deben partir (agregar acá si aparece otra).
const OS_CON_GUION = ["Hospital Italiano - La Casa del Médico Mutual"];
// Clave para comparar/deduplicar: sin acentos, minúsculas, espacios simples, sin puntos/guiones sueltos en los bordes
function claveOS(str) { return normalizar(str).replace(/\s+/g, " ").replace(/^[\s.\-–—]+|[\s.\-–—]+$/g, "").trim(); }
// Valores que no son una obra social (se representan con la opción "Particular / sin obra social")
const OS_NO_VALIDAS = ["particular", "sin obra social", "no tiene", "no", "ninguna", "-", "s/os", "sin os"];
function separarOS(str) {
  const prot = new Set(OS_CON_GUION.map(x => normalizar(x).replace(/\s+/g, " ").trim()));
  return (str || "").split(/\s*(?:[,\/+;&]|\s+(?:y|e|o)\s+)\s*/i)
    .flatMap(parte => prot.has(normalizar(parte).replace(/\s+/g, " ").trim()) ? [parte] : parte.split(/\s*[-–—]\s*/))
    .map(s => s.replace(/^[\s.\-–—]+|[\s.\-–—]+$/g, "").trim()).filter(Boolean);
}

// Desplegable de obra social: catálogo (Derivadores → Obras sociales) + lo cargado en las fichas.
// Permite una 2da obra social (se guarda como "A y B") y agregar una nueva al catálogo.
function SelectObraSocial({ value, onChange, pacientes }) {
  const { items: externos, agregar } = useDerivadores();
  const [slotExtra, setSlotExtra] = useState(false);
  const [agregandoIdx, setAgregandoIdx] = useState(null);
  const [nueva, setNueva] = useState("");

  const catalogoOS = externos.filter(x => x.tipo === "obra_social").map(x => x.nombre);
  const mapa = new Map();
  const sumar = v => {
    const t = (v || "").replace(/\s+/g, " ").trim(), k = claveOS(t);
    if (k && !OS_NO_VALIDAS.includes(k) && !mapa.has(k)) mapa.set(k, t);
  };
  catalogoOS.forEach(n => separarOS(n).forEach(sumar));
  (pacientes || []).forEach(p => separarOS(p.obraSocial || p.obra_social).forEach(sumar));
  const opciones = [...mapa.values()].sort((a, b) => a.localeCompare(b, "es"));

  const partes = separarOS(value);
  const lista = partes.length ? [...partes] : [""];
  if (slotExtra) lista.push("");

  function guardarLista(l) {
    const vistos = new Set();
    onChange(l.map(x => (x || "").trim()).filter(x => {
      const k = claveOS(x);
      if (!k || vistos.has(k)) return false;
      vistos.add(k); return true;
    }).join(" y "));
  }
  function setParte(i, v) {
    if (v === "__nueva__") { setAgregandoIdx(i); setNueva(""); return; }
    const l = [...lista]; l[i] = v;
    if (i >= partes.length) setSlotExtra(false);
    guardarLista(l);
  }
  function quitarParte(i) {
    if (i >= partes.length) { setSlotExtra(false); return; }
    guardarLista(lista.filter((_, j) => j !== i));
  }
  async function confirmarNueva() {
    const nom = nueva.trim();
    if (!nom) return;
    const existente = opciones.find(o => claveOS(o) === claveOS(nom));
    const final = existente || nom;
    if (!existente && !externos.some(x => x.tipo === "obra_social" && claveOS(x.nombre) === claveOS(nom))) {
      try { await agregar({ ...FORM_OS_VACIO, nombre: nom }); } catch (e) { console.error(e); }
    }
    const i = agregandoIdx;
    setAgregandoIdx(null); setNueva("");
    setParte(i, final);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {lista.map((parte, i) => {
        if (agregandoIdx === i) return (
          <div key={i} style={{ display: "flex", gap: 6 }}>
            <input autoFocus style={{ ...inputStyle, flex: 1 }} placeholder="Nombre de la nueva obra social" value={nueva}
              onChange={e => setNueva(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); confirmarNueva(); } if (e.key === "Escape") setAgregandoIdx(null); }} />
            <button type="button" onClick={confirmarNueva} style={{ border: "none", background: "#4338CA", color: "#fff", borderRadius: 8, padding: "0 12px", fontWeight: 700, cursor: "pointer" }}>OK</button>
            <button type="button" onClick={() => setAgregandoIdx(null)} style={{ border: "1px solid #DDD", background: "#fff", borderRadius: 8, padding: "0 10px", cursor: "pointer" }}>✕</button>
          </div>
        );
        const valSel = OS_NO_VALIDAS.includes(claveOS(parte)) ? "" : (opciones.find(o => claveOS(o) === claveOS(parte)) || parte);
        return (
          <div key={i} style={{ display: "flex", gap: 6 }}>
            <select style={{ ...inputStyle, flex: 1 }} value={valSel} onChange={e => setParte(i, e.target.value)}>
              <option value="">{i === 0 ? "Particular / sin obra social" : "— Elegir 2da obra social —"}</option>
              {valSel && !opciones.includes(valSel) && <option value={valSel}>{valSel}</option>}
              {opciones.map(o => <option key={o} value={o}>{o}</option>)}
              <option value="__nueva__">➕ Agregar nueva…</option>
            </select>
            {i > 0 && <button type="button" title="Quitar" onClick={() => quitarParte(i)} style={{ border: "1px solid #DDD", background: "#fff", borderRadius: 8, padding: "0 10px", cursor: "pointer" }}>✕</button>}
          </div>
        );
      })}
      {!slotExtra && partes.length > 0 && agregandoIdx === null && (
        <button type="button" onClick={() => setSlotExtra(true)} style={{ alignSelf: "flex-start", border: "none", background: "none", color: "#4338CA", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: 0 }}>＋ Otra obra social</button>
      )}
    </div>
  );
}

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
      style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, color: copied ? "#059669" : "#4338CA", padding: "0 4px", fontWeight: 600 }}>
      {copied ? "✓" : "📋"}
    </button>
  );
}

// ─── ANOTADOR DE PEDIDOS ────────────────────────────────────────────
// Recordatorio interno, independiente de stock. Tabla propia: pedidos_pendientes.
// Al tildar un ítem (solo el cuadrado) se marca completado y desaparece de la lista.
function AnotadorPedidos() {
  const [items, setItems] = useState([]);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [errorTabla, setErrorTabla] = useState("");
  const [editId, setEditId] = useState(null);
  const [editTexto, setEditTexto] = useState("");

  useEffect(() => {
    let activo = true;
    (async () => {
      const { data: rows, error } = await supabase.from("pedidos_pendientes").select("*").eq("completado", false).order("created_at");
      if (!activo) return;
      if (error) { setErrorTabla(error.message); return; }
      setItems(rows || []);
    })();
    const ch = supabase.channel("realtime-pedidos_pendientes")
      .on("postgres_changes", { event: "*", schema: "public", table: "pedidos_pendientes" }, payload => {
        setItems(prev => {
          if (payload.eventType === "INSERT") {
            if (payload.new.completado || prev.find(r => r.id === payload.new.id)) return prev;
            return [...prev, payload.new];
          }
          if (payload.eventType === "UPDATE") {
            if (payload.new.completado) return prev.filter(r => r.id !== payload.new.id);
            return prev.find(r => r.id === payload.new.id)
              ? prev.map(r => r.id === payload.new.id ? payload.new : r)
              : [...prev, payload.new].sort((a,b) => (a.created_at||"").localeCompare(b.created_at||""));
          }
          if (payload.eventType === "DELETE") return prev.filter(r => r.id !== payload.old.id);
          return prev;
        });
      }).subscribe();
    return () => { activo = false; supabase.removeChannel(ch); };
  }, []);

  async function agregar() {
    const t = texto.trim();
    if (!t || guardando) return;
    setGuardando(true);
    const { data: row, error } = await supabase.from("pedidos_pendientes")
      .insert({ texto: t, creado_por: window.__sonaraUsuario || null }).select().single();
    setGuardando(false);
    if (error) { alert("No se pudo guardar: " + error.message); return; }
    setItems(prev => prev.find(r => r.id === row.id) ? prev : [...prev, row]);
    setTexto("");
  }

  function empezarEdicion(item) { setEditId(item.id); setEditTexto(item.texto || ""); }
  function cancelarEdicion() { setEditId(null); setEditTexto(""); }

  async function guardarEdicion(item) {
    const t = editTexto.trim();
    if (!t) return alert("El pedido no puede quedar vacío.");
    if (t === item.texto) { cancelarEdicion(); return; }
    setItems(prev => prev.map(r => r.id === item.id ? { ...r, texto: t } : r));
    cancelarEdicion();
    const { error } = await supabase.from("pedidos_pendientes").update({ texto: t }).eq("id", item.id);
    if (error) {
      alert("No se pudo guardar la edición: " + error.message);
      setItems(prev => prev.map(r => r.id === item.id ? item : r));
      return;
    }
    logAuditoria(window.__sonaraUsuario, "ACTUALIZAR", "pedidos_pendientes", `Pedido editado: "${item.texto}" → "${t}"`, item, { ...item, texto: t });
  }

  async function tildar(item) {
    setItems(prev => prev.filter(r => r.id !== item.id));
    const { error } = await supabase.from("pedidos_pendientes")
      .update({ completado: true, completado_por: window.__sonaraUsuario || null, completado_at: new Date().toISOString() })
      .eq("id", item.id);
    if (error) {
      alert("No se pudo marcar como pedido: " + error.message);
      setItems(prev => [...prev, item].sort((a,b) => (a.created_at||"").localeCompare(b.created_at||"")));
      return;
    }
    logAuditoria(window.__sonaraUsuario, "ACTUALIZAR", "pedidos_pendientes", `Pedido "${item.texto}" marcado como realizado`, item, null);
  }

  return (
    <div style={{ background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>📝 Pedidos</div>
        <span style={{ fontSize: 12, color: "#888" }}>{items.length} pendiente{items.length !== 1 ? "s" : ""}</span>
      </div>
      {errorTabla ? (
        <div style={{ fontSize: 12, color: "#B91C1C", background: "#FEE2E2", borderRadius: 8, padding: "10px 12px" }}>
          No se pudo cargar el anotador ({errorTabla}). Falta crear la tabla <b>pedidos_pendientes</b> en Supabase.
        </div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <input value={texto} onChange={e => setTexto(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") agregar(); }}
              placeholder="Ej: Oticon Intent 1 miniRITE R beige — Pérez (der) · Pilas 312 · Domos 8mm"
              style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1.5px solid #E5E7EB", fontSize: 13, outline: "none", minWidth: 0 }} />
            <button onClick={agregar} disabled={!texto.trim() || guardando}
              style={{ background: texto.trim() ? "#1a6b6b" : "#CBD5E1", color: "#fff", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: texto.trim() ? "pointer" : "default", whiteSpace: "nowrap" }}>
              + Anotar
            </button>
          </div>
          {items.length === 0
            ? <div style={{ color: "#aaa", fontSize: 13, textAlign: "center", padding: 12 }}>No hay pedidos pendientes</div>
            : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {items.map(it => (
                  <div key={it.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 10px", borderRadius: 8, background: "#FAFBFF", border: "1px solid #F0F0F0" }}>
                    <input type="checkbox" checked={false} onChange={() => tildar(it)}
                      style={{ marginTop: 2, width: 16, height: 16, cursor: "pointer", accentColor: "#1a6b6b" }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {editId === it.id ? (
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <input autoFocus value={editTexto} onChange={e => setEditTexto(e.target.value)}
                            onKeyDown={e => { if (e.key === "Enter") guardarEdicion(it); if (e.key === "Escape") cancelarEdicion(); }}
                            style={{ flex: 1, minWidth: 0, padding: "6px 9px", borderRadius: 7, border: "1.5px solid #1a6b6b", fontSize: 13, outline: "none" }} />
                          <button type="button" onClick={() => guardarEdicion(it)} title="Guardar"
                            style={{ background: "#1a6b6b", color: "#fff", border: "none", borderRadius: 7, padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>✓</button>
                          <button type="button" onClick={cancelarEdicion} title="Cancelar"
                            style={{ background: "#F3F4F6", color: "#555", border: "none", borderRadius: 7, padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>✕</button>
                        </div>
                      ) : (
                        <div onClick={() => empezarEdicion(it)} title="Clic para editar"
                          style={{ fontSize: 13, fontWeight: 600, color: "#1a1a2e", wordBreak: "break-word", cursor: "text" }}>{it.texto}</div>
                      )}
                      <div style={{ fontSize: 11, color: "#888" }}>
                        {it.created_at ? new Date(it.created_at).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }) : ""}{it.creado_por ? ` · ${it.creado_por}` : ""}
                      </div>
                    </div>
                    {editId !== it.id && (
                      <button type="button" onClick={() => empezarEdicion(it)} title="Editar pedido"
                        style={{ background: "none", border: "none", color: "#9CA3AF", cursor: "pointer", fontSize: 14, padding: "0 2px", flexShrink: 0 }}>✏️</button>
                    )}
                  </div>
                ))}
              </div>
            )
          }
        </>
      )}
    </div>
  );
}

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
function Dashboard({ data, db, onNavigate }) {
  const hoy = today();
  const [busqueda, setBusqueda] = useState("");

  const turnosHoy = data.turnos.filter(t => t.fecha === hoy).sort((a,b) => (a.hora||"").localeCompare(b.hora||""));
  const recsHoy = data.recordatorios.filter(r => !r.completado && r.fecha <= hoy).sort((a,b) => (a.fecha+a.hora).localeCompare(b.fecha+b.hora));
  const proximosTurnos = data.turnos.filter(t => t.fecha > hoy).sort((a,b) => (a.fecha+a.hora).localeCompare(b.fecha+b.hora)).slice(0, 5);

  // Turnos de mañana con paciente asignado (para el panel de recordatorios de WhatsApp)
  const manana = proximoDiaHabil(hoy);
  const etiquetaManana = manana === addDays(hoy, 1) ? "de mañana" : `del ${NOMBRES_DIA_REC[new Date(manana + "T12:00:00").getDay()]}`;
  const turnosManana = data.turnos
    .filter(t => t.fecha === manana && t.paciente_id && !ESTADOS_OCULTOS.includes(t.estado) && t.estado !== "bloqueado" && !(t.motivo||"").includes("BLOQUEADO"))
    .sort((a,b) => (a.hora||"").localeCompare(b.hora||""));

  // Pacientes que cumplen años hoy (para el panel de saludos por WhatsApp)
  const cumplesHoy = data.pacientes
    .filter(p => {
      const fn = p.fechaNac || p.fecha_nac;
      if (!fn) return false;
      const [, m, dd] = fn.split("-");
      return parseInt(dd, 10) === new Date().getDate() && parseInt(m, 10) === new Date().getMonth() + 1;
    })
    .sort((a,b) => `${a.apellido} ${a.nombre}`.localeCompare(`${b.apellido} ${b.nombre}`));

  const busquedaResultados = busqueda.length > 1 ? [
    ...data.pacientes.filter(p => normalizar(`${p.nombre} ${p.apellido} ${p.dni||""}`).includes(normalizar(busqueda))).slice(0,4).map(p => ({ tipo: "paciente", label: `${p.apellido}, ${p.nombre}`, sub: p.telefono || p.dni || "", id: p.id })),
    ...data.turnos.filter(t => t.fecha >= hoy && (t.motivo||"").toLowerCase().includes(busqueda.toLowerCase())).slice(0,3).map(t => ({ tipo: "turno", label: t.motivo || "Turno", sub: `${formatFecha(t.fecha)} ${t.hora}`, id: t.id })),
    ...data.recordatorios.filter(r => (r.titulo||"").toLowerCase().includes(busqueda.toLowerCase())).slice(0,3).map(r => ({ tipo: "recordatorio", label: r.titulo, sub: `${formatFecha(r.fecha)} · ${r.hora}`, id: r.id })),
  ] : [];

  const hoyDia = new Date().getDate();
  const hoyMes = new Date().getMonth() + 1;

  return (
    <div>
      {/* Bienvenida + búsqueda */}
      <div style={{ background: "linear-gradient(135deg, #1a6b6b 0%, #145555 100%)", borderRadius: 16, padding: "24px 28px", marginBottom: 20, color: "#fff" }}>
        <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>👋 Bienvenida al sistema</div>
        <div style={{ fontSize: 14, opacity: 0.8, marginBottom: 16 }}>
          {["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"][new Date().getDay()]} {hoyDia} — {turnosHoy.length} turno{turnosHoy.length !== 1 ? "s" : ""} hoy
        </div>
        <div style={{ position: "relative" }}>
          <input value={busqueda} onChange={e => setBusqueda(e.target.value)}
            placeholder="🔍 Buscar paciente, turno, recordatorio..."
            style={{ width: "100%", padding: "11px 16px", borderRadius: 10, border: "none", fontSize: 14, outline: "none", background: "rgba(255,255,255,0.15)", color: "#fff", boxSizing: "border-box" }}
          />
          {busquedaResultados.length > 0 && (
            <div style={{ position: "absolute", top: "110%", left: 0, right: 0, background: "#fff", borderRadius: 12, boxShadow: "0 8px 30px rgba(0,0,0,0.15)", zIndex: 100, overflow: "hidden" }}>
              {busquedaResultados.map((r, i) => (
                <div key={i} onClick={() => { onNavigate(r.tipo); setBusqueda(""); }}
                  style={{ padding: "10px 16px", cursor: "pointer", borderBottom: "1px solid #F3F4F6", display: "flex", gap: 10, alignItems: "center" }}
                  onMouseEnter={e => e.currentTarget.style.background = "#F8FAFC"}
                  onMouseLeave={e => e.currentTarget.style.background = "#fff"}>
                  <span style={{ fontSize: 16 }}>{r.tipo === "paciente" ? "👤" : r.tipo === "turno" ? "📅" : "🔔"}</span>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "#1a1a2e" }}>{r.label}</div>
                    <div style={{ fontSize: 12, color: "#888" }}>{r.sub}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginBottom: 20 }}>
        {[
          { label: "Pacientes", value: data.pacientes.length, color: "#4338CA", bg: "#EEF2FF", icon: "👤", tab: "paciente" },
          { label: "Turnos hoy", value: turnosHoy.length, color: "#0891B2", bg: "#E0F2FE", icon: "📅", tab: "turno" },
          { label: "Recordatorios", value: recsHoy.length, color: "#D97706", bg: "#FEF3C7", icon: "🔔", tab: "recordatorio" },
          { label: "Insumos pend.", value: data.compras.filter(c => c.estado === "pendiente").length, color: "#991B1B", bg: "#FEE2E2", icon: "🛍️", tab: "compras" },
        ].map(s => (
          <div key={s.label} onClick={() => onNavigate(s.tab)}
            style={{ background: s.bg, borderRadius: 12, padding: "14px 16px", cursor: "pointer", border: `1.5px solid ${s.color}22`, transition: "transform 0.15s" }}
            onMouseEnter={e => e.currentTarget.style.transform = "translateY(-2px)"}
            onMouseLeave={e => e.currentTarget.style.transform = "translateY(0)"}>
            <div style={{ fontSize: 24, marginBottom: 4 }}>{s.icon}</div>
            <div style={{ fontSize: 26, fontWeight: 800, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: 12, color: s.color, opacity: 0.8 }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Anotador de pedidos */}
      <AnotadorPedidos />

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {/* Turnos hoy */}
        <div style={{ background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "16px 18px" }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12, color: "#1a1a2e" }}>📅 Turnos de hoy</div>
          {turnosHoy.length === 0
            ? <div style={{ color: "#aaa", fontSize: 13, textAlign: "center", padding: 16 }}>Sin turnos para hoy</div>
            : turnosHoy.slice(0, 6).map(t => {
              const pac = data.pacientes.find(p => p.id === t.paciente_id);
              return (
                <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "7px 0", borderBottom: "1px solid #F8F8F8" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", minWidth: 40 }}>{t.hora?.slice(0,5)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#1a1a2e", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {pac ? `${pac.apellido}, ${pac.nombre}` : (t.motivo || "Sin paciente")}
                    </div>
                    <div style={{ fontSize: 11, color: "#888" }}>{Array.isArray(t.practicas) && t.practicas.length > 0 ? t.practicas[0] : t.motivo}</div>
                  </div>
                  <Badge estado={t.estado} />
                </div>
              );
            })
          }
        </div>

        {/* Recordatorios pendientes */}
        <div style={{ background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "16px 18px" }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12, color: "#1a1a2e" }}>🔔 Recordatorios pendientes</div>
          {recsHoy.length === 0
            ? <div style={{ color: "#aaa", fontSize: 13, textAlign: "center", padding: 16 }}>Sin recordatorios pendientes</div>
            : recsHoy.slice(0, 6).map(r => (
              <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "7px 0", borderBottom: "1px solid #F8F8F8" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: r.fecha < hoy ? "#DC2626" : "#D97706", minWidth: 40 }}>{r.fecha < hoy ? "⚠️" : "📅"}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#1a1a2e" }}>{r.titulo}</div>
                  <div style={{ fontSize: 11, color: "#888" }}>{formatFecha(r.fecha)}{r.hora ? ` · ${r.hora.slice(0,5)}` : ""}</div>
                </div>
                {r.tipo === "posventa" && (() => {
                  const link = linkPosventaWhatsApp(r, data.pacientes.find(p => p.id === r.paciente_id));
                  return link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" title="Escribirle por WhatsApp"
                      style={{ background: "#25D366", color: "#fff", borderRadius: 8, padding: "5px 10px", fontSize: 11, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", alignSelf: "center" }}>
                      📱 Enviar
                    </a>
                  ) : null;
                })()}
                {db && (
                  <button onClick={async () => { await db.actualizarRecordatorio({ ...r, completado: true }); }}
                    title="Marcar como hecho"
                    style={{ background: "#ECFDF5", color: "#059669", border: "1px solid #A7F3D0", borderRadius: 8, padding: "4px 9px", fontSize: 12, fontWeight: 700, cursor: "pointer", alignSelf: "center", flexShrink: 0 }}>
                    ✓
                  </button>
                )}
              </div>
            ))
          }
        </div>
      </div>

      {/* Recordatorios de WhatsApp para los turnos del próximo día hábil */}
      <div style={{ background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "16px 18px", marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>📲 Recordatorios {etiquetaManana} por WhatsApp</div>
          <span style={{ fontSize: 12, color: "#888" }}>{turnosManana.length} turno{turnosManana.length !== 1 ? "s" : ""}</span>
        </div>
        {turnosManana.length === 0
          ? <div style={{ color: "#aaa", fontSize: 13, textAlign: "center", padding: 16 }}>No hay turnos con paciente asignado {etiquetaManana === "de mañana" ? "para mañana" : `para el ${etiquetaManana.slice(4)}`}</div>
          : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {turnosManana.map(t => {
                const pac = data.pacientes.find(p => p.id === t.paciente_id);
                const link = pac ? linkRecordatorioWhatsApp(t, pac) : null;
                return (
                  <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 10px", borderRadius: 8, background: "#FAFBFF", border: "1px solid #F0F0F0" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", minWidth: 40 }}>{t.hora?.slice(0,5)}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "#1a1a2e", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {pac ? `${pac.apellido}, ${pac.nombre}` : "Paciente"}
                      </div>
                      <div style={{ fontSize: 11, color: "#888" }}>{pac?.telefono || "Sin teléfono cargado"}</div>
                    </div>
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer"
                        style={{ background: "#25D366", color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", textDecoration: "none", whiteSpace: "nowrap" }}>
                        📱 Enviar
                      </a>
                    ) : (
                      <span style={{ fontSize: 11, color: "#B91C1C", background: "#FEE2E2", borderRadius: 8, padding: "7px 12px", fontWeight: 600, whiteSpace: "nowrap" }}>Sin teléfono</span>
                    )}
                  </div>
                );
              })}
            </div>
          )
        }
      </div>

      {/* Saludos de cumpleaños por WhatsApp (pacientes que cumplen hoy) */}
      <div style={{ background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "16px 18px", marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>🎂 Cumpleaños de hoy por WhatsApp</div>
          <span style={{ fontSize: 12, color: "#888" }}>{cumplesHoy.length} paciente{cumplesHoy.length !== 1 ? "s" : ""}</span>
        </div>
        {cumplesHoy.length === 0
          ? <div style={{ color: "#aaa", fontSize: 13, textAlign: "center", padding: 16 }}>Ningún paciente cumple años hoy</div>
          : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {cumplesHoy.map(pac => {
                const link = linkSaludoCumpleWhatsApp(pac);
                return (
                  <div key={pac.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 10px", borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA" }}>
                    <span style={{ fontSize: 18, minWidth: 40, textAlign: "center" }}>🎉</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "#1a1a2e", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {pac.apellido}, {pac.nombre}
                      </div>
                      <div style={{ fontSize: 11, color: "#888" }}>{pac.telefono || "Sin teléfono cargado"}</div>
                    </div>
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer"
                        style={{ background: "#25D366", color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", textDecoration: "none", whiteSpace: "nowrap" }}>
                        📱 Saludar
                      </a>
                    ) : (
                      <span style={{ fontSize: 11, color: "#B91C1C", background: "#FEE2E2", borderRadius: 8, padding: "7px 12px", fontWeight: 600, whiteSpace: "nowrap" }}>Sin teléfono</span>
                    )}
                  </div>
                );
              })}
            </div>
          )
        }
      </div>
    </div>
  );
}

// ─── SUPABASE HOOK ────────────────────────────────────────────────────────────
async function logAuditoria(usuario, accion, tabla, descripcion, datosAnteriores = null, datosNuevos = null) {
  try {
    await supabase.from("auditoria").insert({
      usuario: usuario || "Sistema", accion, tabla, descripcion,
      datos_anteriores: datosAnteriores, datos_nuevos: datosNuevos,
    });
  } catch(e) { console.warn("Log auditoria:", e); }
}

function useSupabase() {
  const [data, setData] = useState({ pacientes: [], turnos: [], ventas: [], recordatorios: [], compras: [], stock: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const undoStack = React.useRef([]);
  const redoStack = React.useRef([]);
  const undoProcesando = React.useRef(false);

  function emitirUndo() {
    window.__sonaraUndo = undoStack.current;
    window.__sonaraRedo = redoStack.current;
    window.dispatchEvent(new Event("sonara-undo-update"));
  }

  function pushUndo(accion) {
    undoStack.current = [accion, ...undoStack.current.slice(0, 19)];
    redoStack.current = []; // una acción nueva invalida lo que se podía rehacer
    emitirUndo();
  }

  // Columnas calculadas por Postgres que no se pueden escribir
  const COLUMNAS_GENERADAS = { compras: ["saldo"] };
  function limpiarFila(tabla, fila) {
    const out = { ...fila };
    (COLUMNAS_GENERADAS[tabla] || []).forEach(k => delete out[k]);
    return out;
  }
  function chequear(res) {
    if (res && res.error) throw new Error(res.error.message);
    return res;
  }
  // Transforma filas crudas de Supabase al formato que usa cada tabla en el estado local
  function transformar(tabla, rows) {
    if (tabla === "ventas") return rows.map(fromDBVenta);
    if (tabla === "pacientes") return rows.map(fromDB);
    return rows;
  }
  const ORDEN_TABLAS = {
    pacientes: [["apellido", true]],
    turnos: [["fecha", true], ["hora", true]],
    ventas: [["fecha", false]],
    recordatorios: [["fecha", true], ["hora", true]],
    compras: [["fecha", false]],
  };
  async function recargarTabla(tabla) {
    const { data: rows, error } = await traerTodas(() => {
      let q = supabase.from(tabla).select("*");
      (ORDEN_TABLAS[tabla] || []).forEach(([col, asc]) => { q = q.order(col, { ascending: asc }); });
      return q;
    });
    if (error) throw new Error(error.message);
    setData(d => ({ ...d, [tabla]: transformar(tabla, rows || []) }));
  }

  async function insertarFilas(tabla, filas) {
    chequear(await supabase.from(tabla).insert(filas.map(f => limpiarFila(tabla, f))));
  }
  async function borrarFilas(tabla, ids) {
    chequear(await supabase.from(tabla).delete().in("id", ids));
  }
  async function actualizarFilas(tabla, filas) {
    for (const f of filas) {
      chequear(await supabase.from(tabla).update(limpiarFila(tabla, f)).eq("id", f.id));
    }
  }

  // Aplica una acción hacia atrás (deshacer) o hacia adelante (rehacer)
  async function aplicarAccion(accion, sentido) {
    const atras = sentido === "deshacer";
    const t = accion.tabla;
    switch (accion.tipo) {
      case "crear":
        if (atras) await borrarFilas(t, [accion.item.id]); else await insertarFilas(t, [accion.item]);
        break;
      case "eliminar":
        if (atras) await insertarFilas(t, [accion.item]); else await borrarFilas(t, [accion.item.id]);
        break;
      case "actualizar":
        await actualizarFilas(t, [atras ? accion.itemAnterior : accion.item]);
        break;
      case "crear_varios":
        if (atras) await borrarFilas(t, accion.items.map(it => it.id)); else await insertarFilas(t, accion.items);
        break;
      case "eliminar_varios":
        if (atras) await insertarFilas(t, accion.items); else await borrarFilas(t, accion.items.map(it => it.id));
        break;
      case "actualizar_varios":
        if (atras) await actualizarFilas(t, accion.itemsAnteriores);
        else chequear(await supabase.from(t).update(accion.cambios).in("id", accion.itemsAnteriores.map(it => it.id)));
        break;
      default:
        throw new Error("Tipo de acción desconocido: " + accion.tipo);
    }
    await recargarTabla(t);
  }

  async function deshacerUltima() {
    const accion = undoStack.current[0];
    if (!accion || undoProcesando.current) return;
    undoProcesando.current = true;
    try {
      await aplicarAccion(accion, "deshacer");
      undoStack.current = undoStack.current.slice(1);
      redoStack.current = [accion, ...redoStack.current.slice(0, 19)];
      emitirUndo();
      logAuditoria(window.__sonaraUsuario, "DESHACER", accion.tabla, accion.descripcion, null, null);
      alert(`↩ Deshecho: ${accion.descripcion}`);
    } catch(e) {
      alert("No se pudo deshacer: " + e.message);
    } finally { undoProcesando.current = false; }
  }

  async function rehacerUltima() {
    const accion = redoStack.current[0];
    if (!accion || undoProcesando.current) return;
    undoProcesando.current = true;
    try {
      await aplicarAccion(accion, "rehacer");
      redoStack.current = redoStack.current.slice(1);
      undoStack.current = [accion, ...undoStack.current.slice(0, 19)];
      emitirUndo();
      logAuditoria(window.__sonaraUsuario, "REHACER", accion.tabla, accion.descripcion, null, null);
      alert(`↪ Rehecho: ${accion.descripcion}`);
    } catch(e) {
      alert("No se pudo rehacer: " + e.message);
    } finally { undoProcesando.current = false; }
  }

  useEffect(() => {
    cargarTodo();
    const tablas = ["pacientes", "turnos", "ventas", "recordatorios", "compras", "stock"];
    const channels = tablas.map(tabla =>
      supabase.channel(`realtime-${tabla}`)
        .on("postgres_changes", { event: "*", schema: "public", table: tabla }, payload => {
          setData(prev => {
            const lista = [...prev[tabla]];
            // Convertir la fila cruda al formato que usa la app (ventas/pacientes)
            const nueva = payload.new && payload.new.id ? transformar(tabla, [payload.new])[0] : payload.new;
            if (payload.eventType === "INSERT") {
              if (!lista.find(r => r.id === nueva.id)) return { ...prev, [tabla]: [...lista, nueva] };
            } else if (payload.eventType === "UPDATE") {
              // Supabase no siempre manda las columnas grandes que no cambiaron (ej. `historia`):
              // se combina con la fila que ya teníamos para no vaciarlas en pantalla.
              const crudo = payload.new || {};
              return { ...prev, [tabla]: lista.map(r => {
                if (r.id !== nueva.id) return r;
                const combinada = transformar(tabla, [{ ...r, ...crudo }])[0];
                if (tabla === "pacientes") {
                  if (!Array.isArray(crudo.historia)) combinada.historia = r.historia || [];
                  if (!Array.isArray(crudo.etiquetas)) combinada.etiquetas = r.etiquetas || [];
                }
                return combinada;
              }) };
            } else if (payload.eventType === "DELETE") {
              return { ...prev, [tabla]: lista.filter(r => r.id !== payload.old.id) };
            }
            return prev;
          });
        }).subscribe()
    );
    return () => channels.forEach(ch => supabase.removeChannel(ch));
  }, []);

  // ── Re-sincronización de la agenda ────────────────────────────────────────
  // El realtime de Supabase NO re-envía los cambios que se perdieron mientras la
  // pestaña estuvo en segundo plano, la compu suspendida o sin conexión. Por eso un
  // usuario podía no ver un turno/bloqueo creado desde otro usuario hasta recargar.
  // Volvemos a traer turnos y recordatorios al volver a la pestaña, al recuperar
  // conexión y cada 2 minutos mientras la app está visible.
  useEffect(() => {
    let ultimo = Date.now();
    let enCurso = false;
    async function refrescarAgenda(forzar = false) {
      if (enCurso) return;
      if (!forzar && Date.now() - ultimo < 15000) return;
      enCurso = true;
      try {
        const [tur, rec] = await Promise.all([
          traerTodas(() => supabase.from("turnos").select("*").order("fecha").order("hora")),
          traerTodas(() => supabase.from("recordatorios").select("*").order("fecha").order("hora")),
        ]);
        if (!tur.error && !rec.error) {
          setData(prev => ({ ...prev, turnos: tur.data || [], recordatorios: rec.data || [] }));
          ultimo = Date.now();
        }
      } catch (e) { console.error("Error re-sincronizando agenda:", e); }
      finally { enCurso = false; }
    }
    const alVolver = () => { if (document.visibilityState === "visible") refrescarAgenda(); };
    const alReconectar = () => refrescarAgenda(true);
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    window.addEventListener("online", alReconectar);
    const intervalo = setInterval(() => { if (document.visibilityState === "visible") refrescarAgenda(true); }, 120000);
    return () => {
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("focus", alVolver);
      window.removeEventListener("online", alReconectar);
      clearInterval(intervalo);
    };
  }, []);

  // Supabase devuelve como máximo 1000 filas por consulta: se trae todo por páginas
  async function traerTodas(armarQuery) {
    const PAGINA = 1000;
    let todas = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data: filas, error } = await armarQuery().order("id").range(desde, desde + PAGINA - 1);
      if (error) return { data: null, error };
      todas = todas.concat(filas || []);
      if (!filas || filas.length < PAGINA) break;
    }
    return { data: todas, error: null };
  }

  async function cargarTodo() {
    try {
      const [pac, tur, ven, rec, com, stk] = await Promise.all([
        traerTodas(() => supabase.from("pacientes").select("*").order("apellido")),
        traerTodas(() => supabase.from("turnos").select("*").order("fecha").order("hora")),
        traerTodas(() => supabase.from("ventas").select("*").order("fecha", { ascending: false })),
        traerTodas(() => supabase.from("recordatorios").select("*").order("fecha").order("hora")),
        traerTodas(() => supabase.from("compras").select("*").order("fecha", { ascending: false })),
        traerTodas(() => supabase.from("stock").select("*").order("created_at", { ascending: false })),
      ]);
      if (pac.error || tur.error) throw new Error(pac.error?.message || tur.error?.message);
      setData({
        pacientes: (pac.data || []).map(fromDB),
        turnos: tur.data || [],
        ventas: (ven.data || []).map(fromDBVenta),
        recordatorios: rec.data || [],
        compras: com.data || [],
        stock: stk.data || [],
      });
    } catch(e) { setError(e.message); }
    finally { setLoading(false); }
  }

  // ── toDB / fromDB ─────────────────────────────────────────────────────────
  function toDB(pac) {
    return {
      nombre: pac.nombre || "", apellido: pac.apellido || "",
      dni: pac.dni || "", fecha_nac: (pac.fechaNac || pac.fecha_nac) ? (pac.fechaNac || pac.fecha_nac) : null,
      telefono: pac.telefono || "", email: pac.email || "",
      obra_social: pac.obraSocial || pac.obra_social || "",
      nro_afiliado: pac.nroAfiliado || pac.nro_afiliado || "",
      direccion: pac.direccion || "", localidad: pac.localidad || "",
      diagnostico: pac.diagnostico || "", antecedentes: pac.antecedentes || "",
      notas: pac.notas || "", derivado_por: pac.derivadoPor || pac.derivado_por || "",
      audifono: pac.audifono || pac.audifono_der || "",
      audifono_der: pac.audifono_der || "", audifono_der_anio: pac.audifono_der_anio || "",
      audifono_izq: pac.audifono_izq || "", audifono_izq_anio: pac.audifono_izq_anio || "",
      audifono_der_serie: pac.audifono_der_serie || "", audifono_der_fecha: pac.audifono_der_fecha || null,
      audifono_izq_serie: pac.audifono_izq_serie || "", audifono_izq_fecha: pac.audifono_izq_fecha || null,
      historia: Array.isArray(pac.historia) ? pac.historia : [],
      etiquetas: Array.isArray(pac.etiquetas) ? pac.etiquetas : [],
      acompanante_nombre: pac.acompanante_nombre || "",
      acompanante_parentesco: pac.acompanante_parentesco || "",
    };
  }

  function fromDB(row) {
    return {
      ...row,
      fechaNac: row.fecha_nac || "",
      obraSocial: row.obra_social || "",
      nroAfiliado: row.nro_afiliado || "",
      derivadoPor: row.derivado_por || "",
      audifono: row.audifono || "",
      audifono_der: row.audifono_der || row.audifono || "",
      audifono_der_anio: row.audifono_der_anio || "",
      audifono_izq: row.audifono_izq || "",
      audifono_izq_anio: row.audifono_izq_anio || "",
      audifono_der_serie: row.audifono_der_serie || "", audifono_der_fecha: row.audifono_der_fecha || "",
      audifono_izq_serie: row.audifono_izq_serie || "", audifono_izq_fecha: row.audifono_izq_fecha || "",
      historia: Array.isArray(row.historia) ? row.historia : [],
      etiquetas: Array.isArray(row.etiquetas) ? row.etiquetas : [],
      acompanante_nombre: row.acompanante_nombre || "",
      acompanante_parentesco: row.acompanante_parentesco || "",
    };
  }

  function toDBTurno(t) {
    return {
      paciente_id: t.paciente_id || null, fecha: t.fecha, hora: t.hora, hora_fin: t.hora_fin || "",
      motivo: t.motivo || "", practicas: Array.isArray(t.practicas) ? t.practicas : [],
      profesional: t.profesional || "", estado: t.estado || "pendiente",
      notas: t.notas || "", color_custom: t.color_custom || null,
      creado_por: t.creado_por || "",
    };
  }

  function toDBVenta(v) {
    return {
      paciente_id: v.paciente_id || null, fecha: v.fecha, dispositivo: v.dispositivo || "Audífono",
      marca_der: v.marca_der || "", modelo_der: v.modelo_der || "",
      marca_izq: v.marca_izq || "", modelo_izq: v.modelo_izq || "",
      oido: v.oido || "bilateral", precio: parseFloat(v.precio) || null,
      obra_social_cubre: parseFloat(v.obraSocialCubre || v.obra_social_cubre) || null,
      condicion_pago_os: v.condicion_pago_os || "",
      saldo_paciente: parseFloat(v.saldoPaciente || v.saldo_paciente) || null,
      condicion_pago_paciente: v.condicion_pago_paciente || "",
      estado: v.estado || "seleccion",
      // El pipeline admite un solo estado a la vez (cada cambio queda como evolución en la HC)
      estados: v.estado ? [v.estado] : [],
      derivado_por: v.derivado_por || v.derivadoPor || "",
      observaciones: v.obra_social_directa
        ? (v.obra_social_directa + (v.observaciones ? " · " + v.observaciones : ""))
        : (v.observaciones || ""),
      pagos: Array.isArray(v.pagos) ? v.pagos : [],
      seguimiento: Array.isArray(v.seguimiento) ? v.seguimiento : [],
    };
  }

  function fromDBVenta(row) {
    return {
      ...row,
      obraSocialCubre: row.obra_social_cubre || "",
      saldoPaciente: row.saldo_paciente || "",
      marca_der: row.marca_der || "", modelo_der: row.modelo_der || "",
      pagos: Array.isArray(row.pagos) ? row.pagos : [],
      seguimiento: Array.isArray(row.seguimiento) ? row.seguimiento : [],
      estados: Array.isArray(row.estados) ? row.estados : (row.estado ? [row.estado] : []),
      derivadoPor: row.derivado_por || "",
    };
  }

  function toDBRec(r) {
    return {
      titulo: r.titulo || "", fecha: r.fecha, hora: r.hora || "09:00",
      tipo: r.tipo || "seguimiento", paciente_id: r.paciente_id || null,
      descripcion: r.descripcion || "", completado: r.completado || false,
      momento: "antes",
      ...(r.serie_id ? { serie_id: r.serie_id } : {}),
    };
  }

  // ── Posventa: (re)programa los recordatorios de seguimiento de un paciente ──
  // Se llama cuando cambia la fecha de retiro de un audífono. Borra los de posventa
  // pendientes (no completados) y crea los nuevos; solo los que caen de hoy en adelante.
  const programarPosventa = useCallback(async (pac, fechaEntrega) => {
    if (!pac?.id || !fechaEntrega) return;
    const { data: viejos } = await supabase.from("recordatorios").select("id")
      .eq("paciente_id", pac.id).eq("tipo", "posventa").eq("completado", false);
    const idsViejos = (viejos || []).map(r => r.id);
    if (idsViejos.length) await supabase.from("recordatorios").delete().in("id", idsViejos);
    const hoy = hoyLocal();
    const nombre = `${pac.apellido || ""}, ${pac.nombre || ""}`;
    const equipo = [...new Set([pac.audifono_der, pac.audifono_izq].filter(Boolean))].join(" / ");
    const nuevos = SEGUIMIENTO_POSVENTA.map(s => ({
      titulo: `Posventa ${s.etiqueta} · ${nombre}`,
      fecha: sumarMesesClamp(fechaEntrega, s.meses), hora: "09:00", tipo: "posventa", paciente_id: pac.id,
      descripcion: `Seguimiento posventa: ${s.etiqueta} desde la entrega (${formatFecha(fechaEntrega)})${equipo ? ` · ${equipo}` : ""}.`,
      completado: false,
    })).filter(r => r.fecha >= hoy);
    let rows = [];
    if (nuevos.length) {
      const { data: ins, error } = await supabase.from("recordatorios").insert(nuevos.map(toDBRec)).select();
      if (!error) rows = ins || [];
    }
    setData(d => ({ ...d, recordatorios: [...d.recordatorios.filter(r => !idsViejos.includes(r.id)), ...rows] }));
    if (rows.length) logAuditoria(window.__sonaraUsuario, "CREAR", "recordatorios", `Posventa programada · ${nombre} (${rows.length})`, null, rows[0]);
  }, []);

  // Devuelve la fecha de retiro más reciente que cambió entre `anterior` y `nuevo` (o null)
  function fechaRetiroNueva(nuevo, anterior) {
    const fechas = ["der", "izq"]
      .map(l => nuevo?.[`audifono_${l}_fecha`] && nuevo[`audifono_${l}_fecha`] !== (anterior?.[`audifono_${l}_fecha`] || "") ? nuevo[`audifono_${l}_fecha`] : null)
      .filter(Boolean).sort();
    return fechas.length ? fechas[fechas.length - 1] : null;
  }

  // ── CRUD Pacientes ────────────────────────────────────────────────────────
  const agregarPaciente = useCallback(async (pac) => {
    const payload = toDB(pac);
    const { data: row, error } = await supabase.from("pacientes").insert(payload).select().single();
    if (!error && row) {
      const p = fromDB(row);
      setData(d => ({ ...d, pacientes: [...d.pacientes, p] }));
      pushUndo({ tipo: "crear", tabla: "pacientes", item: row, descripcion: `Paciente ${row.apellido}, ${row.nombre} creado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "pacientes", `Paciente ${row.apellido}, ${row.nombre}`, null, row);
      const fRetiro = fechaRetiroNueva(p, null);
      if (fRetiro) await programarPosventa(p, fRetiro);
      return p;
    }
    return null;
  }, []);

  const actualizarPaciente = useCallback(async (pac) => {
    const itemAnterior = data.pacientes.find(p => p.id === pac.id);
    // La historia clínica se maneja solo con agregar/actualizar/eliminarEntradaHC: no se reescribe
    // desde acá, para no borrar evoluciones recién agregadas con una copia vieja del paciente.
    const { historia: _historiaIgnorada, ...payload } = toDB(pac);
    const { error } = await supabase.from("pacientes").update(payload).eq("id", pac.id);
    if (!error) {
      setData(d => ({ ...d, pacientes: d.pacientes.map(p => p.id === pac.id ? { ...p, ...fromDB(payload), historia: p.historia } : p) }));
      if (itemAnterior) {
        const { historia: _hAnt, ...fichaAnterior } = toDB(itemAnterior);
        pushUndo({ tipo: "actualizar", tabla: "pacientes", item: { ...payload, id: pac.id }, itemAnterior: { ...fichaAnterior, id: itemAnterior.id }, descripcion: `Paciente ${pac.apellido}, ${pac.nombre} editado` });
        logAuditoria(window.__sonaraUsuario, "EDITAR", "pacientes", `Paciente ${pac.apellido}, ${pac.nombre}`, fichaAnterior, payload);
      }
      // Si cambió la fecha de retiro de un audífono → (re)programar seguimiento posventa
      const fRetiro = fechaRetiroNueva(pac, itemAnterior);
      if (fRetiro) await programarPosventa(pac, fRetiro);
    }
  }, [data.pacientes]);

  const eliminarPaciente = useCallback(async (id) => {
    const item = data.pacientes.find(p => p.id === id);
    const { data: crudo } = await supabase.from("pacientes").select("*").eq("id", id).maybeSingle();
    const { error } = await supabase.from("pacientes").delete().eq("id", id);
    if (!error) {
      setData(d => ({ ...d, pacientes: d.pacientes.filter(p => p.id !== id) }));
      if (item) {
        pushUndo({ tipo: "eliminar", tabla: "pacientes", item: crudo || { ...toDB(item), id: item.id }, descripcion: `Paciente ${item.apellido}, ${item.nombre} eliminado` });
        logAuditoria(window.__sonaraUsuario, "ELIMINAR", "pacientes", `Paciente ${item.apellido}, ${item.nombre}`, item, null);
      }
    }
  }, [data.pacientes]);

  const agregarEntradaHC = useCallback(async (pacId, entrada) => {
    if (!pacId) return;
    // Leer la historia actual desde la base (no del estado en memoria) para no perder entradas
    // agregadas un instante antes en la misma acción.
    const { data: pacDB } = await supabase.from("pacientes").select("historia, apellido, nombre").eq("id", pacId).maybeSingle();
    const pac = pacDB || data.pacientes.find(p => p.id === pacId);
    if (!pac) return;
    const nueva = { ...entrada, id: uid(), fecha: entrada.fecha || today(), profesional: entrada.profesional || window.__sonaraUsuario || "" };
    const historia = [...(Array.isArray(pac.historia) ? pac.historia : []), nueva];
    await supabase.from("pacientes").update({ historia }).eq("id", pacId);
    setData(d => ({ ...d, pacientes: d.pacientes.map(p => p.id === pacId ? { ...p, historia } : p) }));
    logAuditoria(window.__sonaraUsuario, "CREAR", "historia_clinica", `${pac.apellido}, ${pac.nombre} — ${entrada.tipo || "entrada"}: ${(entrada.descripcion||"").slice(0,80)}`, null, nueva);
  }, [data.pacientes]);

  const actualizarEntradaHC = useCallback(async (pacId, entradaActualizada) => {
    // Siempre partir de la historia guardada en la base, nunca de la copia en memoria
    const { data: pac, error: errLect } = await supabase.from("pacientes").select("historia, apellido, nombre").eq("id", pacId).maybeSingle();
    if (errLect || !pac || !Array.isArray(pac.historia)) { console.error("Error leyendo HC:", errLect); alert("⚠️ No se pudo leer la historia clínica. No se guardó el cambio."); return; }
    const anterior = (pac.historia || []).find(e => e.id === entradaActualizada.id);
    const historia = (pac.historia || []).map(e => e.id === entradaActualizada.id ? { ...e, ...entradaActualizada } : e);
    const { error } = await supabase.from("pacientes").update({ historia }).eq("id", pacId);
    if (error) { console.error("Error editando entrada HC:", error); alert("⚠️ No se pudo guardar la entrada."); return; }
    setData(d => ({ ...d, pacientes: d.pacientes.map(p => p.id === pacId ? { ...p, historia } : p) }));
    // Adjuntos que se quitaron al editar → se borran del almacenamiento
    if (Array.isArray(entradaActualizada.adjuntos)) {
      const quedan = new Set(entradaActualizada.adjuntos.map(a => a.path));
      borrarAdjuntosHC((anterior?.adjuntos || []).filter(a => !quedan.has(a.path)));
    }
    logAuditoria(window.__sonaraUsuario, "EDITAR", "historia_clinica", `${pac.apellido}, ${pac.nombre} — entrada editada`, anterior, entradaActualizada);
  }, [data.pacientes]);

  const eliminarEntradaHC = useCallback(async (pacId, entradaId) => {
    const { data: pac, error: errLect } = await supabase.from("pacientes").select("historia, apellido, nombre").eq("id", pacId).maybeSingle();
    if (errLect || !pac || !Array.isArray(pac.historia)) { console.error("Error leyendo HC:", errLect); alert("⚠️ No se pudo leer la historia clínica. No se eliminó la entrada."); return; }
    const item = (pac.historia || []).find(e => e.id === entradaId);
    const historia = (pac.historia || []).filter(e => e.id !== entradaId);
    const { error } = await supabase.from("pacientes").update({ historia }).eq("id", pacId);
    if (error) { console.error("Error eliminando entrada HC:", error); alert("⚠️ No se pudo eliminar la entrada."); return; }
    setData(d => ({ ...d, pacientes: d.pacientes.map(p => p.id === pacId ? { ...p, historia } : p) }));
    if (item?.adjuntos?.length) borrarAdjuntosHC(item.adjuntos);
    logAuditoria(window.__sonaraUsuario, "ELIMINAR", "historia_clinica", `${pac.apellido}, ${pac.nombre} — entrada eliminada`, item, null);
  }, [data.pacientes]);

  // ── CRUD Turnos ───────────────────────────────────────────────────────────
  const agregarTurno = useCallback(async (turno, opciones = {}) => {
    const payload = toDBTurno(turno);
    const { data: row, error } = await supabase.from("turnos").insert(payload).select().single();
    if (error) { console.error("Error turno:", error); return; }
    setData(d => ({ ...d, turnos: [...d.turnos, row] }));
    if (row) {
      // Las acciones automáticas (ej. bloqueos de feriados) no van a la pila de deshacer
      if (!opciones.sinUndo) pushUndo({ tipo: "crear", tabla: "turnos", item: row, descripcion: `Turno ${row.fecha} ${row.hora?.slice(0,5)} creado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "turnos", `Turno del ${row.fecha} ${row.hora?.slice(0,5)} — ${row.motivo || ""}`, null, row);
    }
  }, []);

  const actualizarTurno = useCallback(async (turno) => {
    const itemAnterior = data.turnos.find(t => t.id === turno.id);
    const payload = { ...toDBTurno(turno), id: turno.id };
    const { error } = await supabase.from("turnos").update(payload).eq("id", turno.id);
    if (!error) {
      setData(d => ({ ...d, turnos: d.turnos.map(t => t.id === turno.id ? { ...t, ...payload } : t) }));
      if (itemAnterior) {
        pushUndo({ tipo: "actualizar", tabla: "turnos", item: payload, itemAnterior, descripcion: `Turno ${turno.fecha} ${turno.hora?.slice(0,5)} editado` });
        logAuditoria(window.__sonaraUsuario, "EDITAR", "turnos", `Turno del ${turno.fecha} ${turno.hora?.slice(0,5)} — ${turno.motivo || ""}`, itemAnterior, payload);
      }
    }
  }, [data.turnos]);

  const eliminarTurno = useCallback(async (id, opciones = {}) => {
    const item = data.turnos.find(t => t.id === id);
    const { error } = await supabase.from("turnos").delete().eq("id", id);
    if (!error) {
      setData(d => ({ ...d, turnos: d.turnos.filter(t => t.id !== id) }));
      if (item) {
        if (!opciones.sinUndo) pushUndo({ tipo: "eliminar", tabla: "turnos", item, descripcion: `Turno ${item.fecha} ${item.hora?.slice(0,5)} eliminado` });
        logAuditoria(window.__sonaraUsuario, "ELIMINAR", "turnos", `Turno del ${item.fecha} ${item.hora?.slice(0,5)} — ${item.motivo || ""}`, item, null);
      }
    }
  }, [data.turnos]);

  // ── CRUD Ventas ───────────────────────────────────────────────────────────
  const agregarVenta = useCallback(async (venta) => {
    const { data: row } = await supabase.from("ventas").insert(toDBVenta(venta)).select().single();
    if (row) {
      setData(d => ({ ...d, ventas: [fromDBVenta(row), ...d.ventas] }));
      pushUndo({ tipo: "crear", tabla: "ventas", item: row, descripcion: `Venta/presupuesto creado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "ventas", `Venta/presupuesto del ${row.fecha || ""}`, null, row);
      // Estado inicial → evolución en la Historia Clínica
      if (row.paciente_id && row.estado) await agregarEntradaHC(row.paciente_id, entradaHCEstadoVenta(row.estado));
    }
    return row;
  }, [agregarEntradaHC]);

  const actualizarVenta = useCallback(async (venta) => {
    const itemAnterior = data.ventas.find(v => v.id === venta.id);
    const payload = { ...toDBVenta(venta), id: venta.id };
    const { error } = await supabase.from("ventas").update(payload).eq("id", venta.id);
    if (!error) {
      setData(d => ({ ...d, ventas: d.ventas.map(v => v.id === venta.id ? { ...v, ...fromDBVenta(payload) } : v) }));
      if (itemAnterior) {
        pushUndo({ tipo: "actualizar", tabla: "ventas", item: payload, itemAnterior: { ...toDBVenta(itemAnterior), id: itemAnterior.id }, descripcion: `Venta editada` });
        logAuditoria(window.__sonaraUsuario, "EDITAR", "ventas", `Venta del ${venta.fecha || ""} — estado: ${payload.estado || ""}`, toDBVenta(itemAnterior), payload);
      }
      // Cada cambio de estado (desde el pipeline o desde Editar) → nueva evolución en la HC, con la fecha del cambio
      if (payload.paciente_id && payload.estado && payload.estado !== (itemAnterior?.estado || "")) {
        await agregarEntradaHC(payload.paciente_id, entradaHCEstadoVenta(payload.estado));
      }
    }
  }, [data.ventas, agregarEntradaHC]);

  const eliminarVenta = useCallback(async (id) => {
    const item = data.ventas.find(v => v.id === id);
    const { data: crudo } = await supabase.from("ventas").select("*").eq("id", id).maybeSingle();
    const { error } = await supabase.from("ventas").delete().eq("id", id);
    if (!error) {
      setData(d => ({ ...d, ventas: d.ventas.filter(v => v.id !== id) }));
      if (item) {
        pushUndo({ tipo: "eliminar", tabla: "ventas", item: crudo || { ...toDBVenta(item), id: item.id }, descripcion: `Venta eliminada` });
        logAuditoria(window.__sonaraUsuario, "ELIMINAR", "ventas", `Venta ${item.fecha}`, item, null);
      }
    }
  }, [data.ventas]);

  // ── CRUD Compras ──────────────────────────────────────────────────────────
  const COLS_COMPRA = ["paciente_id", "fecha", "insumos", "total", "seña", "estado", "notas", "pagos", "creado_por"];
  function sinColumnasGeneradas(obj, cols) {
    const out = {};
    cols.forEach(k => { if (k in obj) out[k] = obj[k]; });
    return out;
  }

  const agregarCompra = useCallback(async (compra) => {
    const total = parseFloat(compra.total) || 0;
    const seña = parseFloat(compra.seña) || 0;
    const estadoAuto = total > 0 && seña >= total ? "pagado" : (compra.estado || "pendiente");
    const payload = sinColumnasGeneradas({ ...compra, estado: estadoAuto }, COLS_COMPRA);
    const { data: row } = await supabase.from("compras").insert(payload).select().single();
    if (row) {
      setData(d => ({ ...d, compras: [row, ...d.compras] }));
      pushUndo({ tipo: "crear", tabla: "compras", item: row, descripcion: `Insumo registrado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "compras", `Insumo del ${row.fecha || ""}`, null, row);
    }
    return row;
  }, []);

  const actualizarCompra = useCallback(async (compra) => {
    const itemAnterior = data.compras.find(c => c.id === compra.id);
    const total = parseFloat(compra.total) || 0;
    const seña = parseFloat(compra.seña) || 0;
    const estadoAuto = total > 0 && seña >= total ? "pagado" : (compra.estado || "pendiente");
    const updated = { ...compra, estado: estadoAuto };
    const payload = sinColumnasGeneradas(updated, COLS_COMPRA);
    const { error } = await supabase.from("compras").update(payload).eq("id", compra.id);
    if (!error) {
      setData(d => ({ ...d, compras: d.compras.map(c => c.id === compra.id ? updated : c) }));
      if (itemAnterior) {
        pushUndo({ tipo: "actualizar", tabla: "compras", item: { ...payload, id: compra.id }, itemAnterior, descripcion: `Insumo editado` });
        logAuditoria(window.__sonaraUsuario, "EDITAR", "compras", `Insumo del ${compra.fecha || ""}`, itemAnterior, updated);
      }
      return { ok: true };
    }
    console.error("actualizarCompra error:", error);
    return { ok: false, error };
  }, [data.compras]);

  const eliminarCompra = useCallback(async (id) => {
    const item = data.compras.find(c => c.id === id);
    const { error } = await supabase.from("compras").delete().eq("id", id);
    if (!error) {
      setData(d => ({ ...d, compras: d.compras.filter(c => c.id !== id) }));
      if (item) {
        pushUndo({ tipo: "eliminar", tabla: "compras", item, descripcion: `Insumo eliminado` });
        logAuditoria(window.__sonaraUsuario, "ELIMINAR", "compras", `Insumo del ${item.fecha || ""}`, item, null);
      }
    }
  }, [data.compras]);

  // ── CRUD Recordatorios ────────────────────────────────────────────────────
  const agregarRecordatorio = useCallback(async (rec) => {
    const { data: row } = await supabase.from("recordatorios").insert(toDBRec(rec)).select().single();
    if (row) {
      setData(d => ({ ...d, recordatorios: [...d.recordatorios, row] }));
      pushUndo({ tipo: "crear", tabla: "recordatorios", item: row, descripcion: `Recordatorio "${row.titulo}" creado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "recordatorios", `Recordatorio "${row.titulo}"`, null, row);
    }
    return row;
  }, []);

  const actualizarRecordatorio = useCallback(async (rec) => {
    const itemAnterior = data.recordatorios.find(r => r.id === rec.id);
    const payload = { ...toDBRec(rec), id: rec.id };
    const { error } = await supabase.from("recordatorios").update(payload).eq("id", rec.id);
    if (!error) {
      setData(d => ({ ...d, recordatorios: d.recordatorios.map(r => r.id === rec.id ? { ...r, ...payload } : r) }));
      if (itemAnterior) pushUndo({ tipo: "actualizar", tabla: "recordatorios", item: payload, itemAnterior, descripcion: `Recordatorio "${rec.titulo || itemAnterior.titulo}" editado` });
    }
  }, [data.recordatorios]);

  const eliminarRecordatorio = useCallback(async (id) => {
    const item = data.recordatorios.find(r => r.id === id);
    const { error } = await supabase.from("recordatorios").delete().eq("id", id);
    if (!error) {
      setData(d => ({ ...d, recordatorios: d.recordatorios.filter(r => r.id !== id) }));
      if (item) pushUndo({ tipo: "eliminar", tabla: "recordatorios", item, descripcion: `Recordatorio "${item.titulo}" eliminado` });
    }
  }, [data.recordatorios]);

  // ── Recordatorios repetidos (series) ──────────────────────────────────────
  const agregarRecordatoriosSerie = useCallback(async (recs) => {
    const { data: rows, error } = await supabase.from("recordatorios").insert(recs.map(toDBRec)).select();
    if (error) { alert("No se pudieron crear los recordatorios repetidos: " + error.message + (String(error.message).includes("serie_id") ? "\n\nFalta correr en Supabase:\nALTER TABLE recordatorios ADD COLUMN IF NOT EXISTS serie_id text;" : "")); return []; }
    if (rows?.length) {
      setData(d => ({ ...d, recordatorios: [...d.recordatorios, ...rows] }));
      pushUndo({ tipo: "crear_varios", tabla: "recordatorios", items: rows, descripcion: `Recordatorio "${rows[0].titulo}" (${rows.length} repeticiones) creado` });
      logAuditoria(window.__sonaraUsuario, "CREAR", "recordatorios", `Recordatorio "${rows[0].titulo}" repetido x${rows.length}`, null, rows[0]);
    }
    return rows || [];
  }, []);

  const actualizarRecordatoriosSerie = useCallback(async (ids, cambios) => {
    const anteriores = data.recordatorios.filter(r => ids.includes(r.id));
    if (!anteriores.length) return;
    const { error } = await supabase.from("recordatorios").update(cambios).in("id", ids);
    if (!error) {
      setData(d => ({ ...d, recordatorios: d.recordatorios.map(r => ids.includes(r.id) ? { ...r, ...cambios } : r) }));
      pushUndo({ tipo: "actualizar_varios", tabla: "recordatorios", itemsAnteriores: anteriores.map(r => ({ ...r })), cambios, descripcion: `${anteriores.length} recordatorios de la serie editados` });
    }
  }, [data.recordatorios]);

  const eliminarRecordatoriosSerie = useCallback(async (ids) => {
    const items = data.recordatorios.filter(r => ids.includes(r.id));
    if (!items.length) return;
    const { error } = await supabase.from("recordatorios").delete().in("id", ids);
    if (!error) {
      setData(d => ({ ...d, recordatorios: d.recordatorios.filter(r => !ids.includes(r.id)) }));
      pushUndo({ tipo: "eliminar_varios", tabla: "recordatorios", items, descripcion: `${items.length} recordatorios de la serie eliminados` });
    }
  }, [data.recordatorios]);

  return {
    data, loading, error,
    agregarPaciente, actualizarPaciente, eliminarPaciente, agregarEntradaHC, actualizarEntradaHC, eliminarEntradaHC,
    agregarTurno, actualizarTurno, eliminarTurno, deshacerUltima, rehacerUltima,
    agregarVenta, actualizarVenta, eliminarVenta,
    agregarCompra, actualizarCompra, eliminarCompra,
    agregarRecordatorio, actualizarRecordatorio, eliminarRecordatorio,
    agregarRecordatoriosSerie, actualizarRecordatoriosSerie, eliminarRecordatoriosSerie,
  };
}

const FORM_PAC_VACIO = { nombre: "", apellido: "", dni: "", fechaNac: "", telefono: "", email: "", direccion: "", localidad: "", obraSocial: "", nroAfiliado: "", diagnostico: "", antecedentes: "", notas: "", derivadoPor: "", audifono: "", historia: [], etiquetas: [], acompanante_nombre: "", acompanante_parentesco: "" };


function SelectorPracticas({ seleccionadas = [], onChange }) {
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {PRACTICAS_LISTA.map(p => {
          const activa = seleccionadas.includes(p);
          return (
            <button type="button" key={p} onClick={() => {
              const nueva = activa ? seleccionadas.filter(x => x !== p) : [...seleccionadas, p];
              onChange(nueva);
            }} style={{
              background: activa ? "#EEF2FF" : "#F3F4F6",
              color: activa ? "#4338CA" : "#6B7280",
              border: activa ? "1.5px solid #6366F1" : "1.5px solid #E5E7EB",
              borderRadius: 20, padding: "4px 12px", fontSize: 12,
              fontWeight: activa ? 700 : 500, cursor: "pointer", transition: "all 0.15s"
            }}>{activa ? "✓ " : ""}{p}</button>
          );
        })}
      </div>
      {seleccionadas.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 12, color: "#4338CA", fontWeight: 600 }}>
          {seleccionadas.length} práctica{seleccionadas.length !== 1 ? "s" : ""} seleccionada{seleccionadas.length !== 1 ? "s" : ""}
        </div>
      )}
    </div>
  );
}

function TarjetaTurno({ t, pacNombre, onEditar, onEliminar, mostrarFecha, saldoPaciente }) {
  const saldo = saldoPaciente ? saldoPaciente(t.paciente_id) : 0;
  const esBloqueado = (t.motivo || "").includes("BLOQUEADO");
  if (esBloqueado) {
    return (
      <div style={{
        background: "repeating-linear-gradient(45deg, #FEE2E2, #FEE2E2 5px, #fff 5px, #fff 10px)",
        border: "1.5px solid #FECACA", borderRadius: 10, padding: "11px 14px",
        display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6
      }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <div style={{ background: "rgba(220,38,38,0.3)", borderRadius: 7, padding: "6px 10px", textAlign: "center", minWidth: 80 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: "#FCA5A5" }}>🔒 {t.hora}</div>
            {t.hora_fin && <div style={{ fontSize: 10, color: "#FCA5A5" }}>hasta {t.hora_fin}</div>}
            {mostrarFecha && <div style={{ fontSize: 10, color: "#FCA5A5" }}>{formatFecha(t.fecha)}</div>}
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: "#991B1B" }}>AGENDA BLOQUEADA</div>
            <div style={{ fontSize: 12, color: "#991B1B" }}>{t.profesional || "Ambas profesionales"}</div>
            <div style={{ fontSize: 11, color: "#991B1B" }}>{t.motivo.replace("🔒 BLOQUEADO: ", "")}</div>
          </div>
        </div>
        <button onClick={() => onEliminar(t.id)} style={{ background: "#DC2626", color: "#fff", border: "none", borderRadius: 7, padding: "5px 9px", fontSize: 12, cursor: "pointer" }}>✕ Desbloquear</button>
      </div>
    );
  }
  return (
    <div style={{ background: "#fff", border: `1.5px solid ${saldo > 0 ? "#FDE68A" : "#F0F0F0"}`, borderRadius: 10, padding: "11px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
        <div style={{ background: "#EEF2FF", borderRadius: 7, padding: "6px 10px", textAlign: "center", minWidth: 80, flexShrink: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: "#1a6b6b" }}>{t.hora}{t.hora_fin ? `–${t.hora_fin}` : ""}</div>
          {mostrarFecha && <div style={{ fontSize: 10, color: "#6366F1" }}>{formatFecha(t.fecha)}</div>}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: "#1a1a2e" }}>{pacNombre(t.paciente_id)}</div>
          <div style={{ fontSize: 12, color: "#888" }}>
            {Array.isArray(t.practicas) && t.practicas.length > 0 
              ? t.practicas.join(" · ") 
              : (t.motivo || "Sin práctica")}
            {t.profesional ? ` · ${t.profesional}` : ""}
          </div>
          {saldo > 0 && (
            <div style={{ fontSize: 11, background: "#FEF3C7", color: "#92400E", borderRadius: 6, padding: "2px 8px", display: "inline-block", marginTop: 3, fontWeight: 700 }}>
              💰 Debe insumos: ${saldo.toLocaleString("es-AR")}
            </div>
          )}
        </div>
        <Badge estado={t.estado} />
      </div>
      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
        <button onClick={() => onEditar(t)} style={{ ...btnSecondary, padding: "5px 11px", fontSize: 12 }}>Editar</button>
        <button onClick={() => onEliminar(t.id)} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 7, padding: "5px 9px", fontSize: 12, cursor: "pointer" }}>✕</button>
      </div>
    </div>
  );
}

function Turnos({ data, db, saldoPaciente, usuario, onNavigate, onEditarPaciente, onAbrirVenta }) {
  const { getDisp } = useDisponibilidad();
  const { fechas: fechasEspeciales } = useFechasEspeciales();
  const [vista, setVista] = useState("semana");
  const [mostrarCancelados, setMostrarCancelados] = useState(false);
  const [mostrarNuevoPacEntrada, setMostrarNuevoPacEntrada] = useState(false);
  const [formNuevoPac, setFormNuevoPac] = useState(FORM_PAC_VACIO);
  const [busquedaEntrada, setBusquedaEntrada] = useState("");
  const [savingPac, setSavingPac] = useState(false);
  const [filtroFecha, setFiltroFecha] = useState(today());
  const [semanaBase, setSemanaBase] = useState(getLunes(today()));
  // Profesionales visibles en la agenda (multi-selección). Se guarda por usuario en este navegador.
  // Formato guardado: { [profKey]: true|false } con las elecciones explícitas; si un profesional
  // no tiene elección guardada, se muestra salvo que tenga `ocultoPorDefecto: true` en PROFESIONALES.
  const claveProfsVisibles = `sonara_profs_visibles_${usuario?.nombre || "general"}`;
  const [eleccionProfs, setEleccionProfs] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(claveProfsVisibles) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(claveProfsVisibles, JSON.stringify(eleccionProfs)); } catch {}
  }, [eleccionProfs, claveProfsVisibles]);
  const profsVisiblesCalc = PROFESIONALES.filter(p => eleccionProfs[p.key] ?? !p.ocultoPorDefecto).map(p => p.key);
  const profsVisibles = profsVisiblesCalc.length > 0 ? profsVisiblesCalc : PROFESIONALES.map(p => p.key);
  const verProf = (key) => profsVisibles.includes(key);
  const todasVisibles = profsVisibles.length === PROFESIONALES.length;
  function toggleProfVisible(key) {
    const visible = verProf(key);
    if (visible && profsVisibles.length === 1) return; // siempre queda al menos una
    setEleccionProfs(prev => ({ ...prev, [key]: !visible }));
  }
  function mostrarTodasProfs() {
    setEleccionProfs(Object.fromEntries(PROFESIONALES.map(p => [p.key, true])));
  }
  const [verCumpleDia, setVerCumpleDia] = useState(null); // fecha del día a mostrar cumples
  const [verEspecialDia, setVerEspecialDia] = useState(null); // fecha del día a mostrar días especiales

  // Modal nueva entrada
  const [modalEntrada, setModalEntrada] = useState(null); // null | { fecha, hora } | { editando: turno }
  const [tipoEntrada, setTipoEntrada] = useState("turno");
  const [colorEntrada, setColorEntrada] = useState("");
  const [formEntrada, setFormEntrada] = useState({});
  const [saving, setSaving] = useState(false);

  // Modal bloqueo
  const [modalBloqueo, setModalBloqueo] = useState(false);

  // HC desde agenda
  const [verHCTurno, setVerHCTurno] = useState(null);
  const [fichaPacienteId, setFichaPacienteId] = useState(null);

  // ── Cumpleaños del día (pacientes + profesionales/derivadores) ───────────────
  function cumplesDelDia(fecha) {
    const d = new Date(fecha + "T12:00:00");
    const dia = d.getDate();
    const mes = d.getMonth() + 1;
    const cumplesFechas = (fechasEspeciales || [])
      .filter(f => f.tipo === "cumpleaños" && f.fecha_dia === dia && f.fecha_mes === mes)
      .map(f => ({ nombre: f.nombre, tipo: "Derivador", id: f.id, _kind: "fecha", fecha }));
    const cumplesPacientes = (data.pacientes || [])
      .filter(p => {
        const fn = p.fechaNac || p.fecha_nac;
        if (!fn) return false;
        const [, m, dd] = fn.split("-");
        return parseInt(dd, 10) === dia && parseInt(m, 10) === mes;
      })
      .map(p => ({ nombre: `${p.apellido}, ${p.nombre}`, tipo: "Paciente", id: p.id, _kind: "paciente", fecha }));
    return [...cumplesFechas, ...cumplesPacientes];
  }

  // Cumpleaños de toda la semana (lunes a domingo), usado para el resumen del lunes
  function cumplesDeLaSemana(lunes) {
    const dias = Array.from({ length: 7 }, (_, i) => addDays(lunes, i));
    return dias.flatMap(f => cumplesDelDia(f));
  }

  // ── Días especiales (festivos) del día ────────────────────────────────────
  function especialesDelDia(fecha) {
    const d = new Date(fecha + "T12:00:00");
    const dia = d.getDate();
    const mes = d.getMonth() + 1;
    return (fechasEspeciales || [])
      .filter(f => f.tipo === "festivo" && f.fecha_dia === dia && f.fecha_mes === mes)
      .map(f => ({ nombre: f.nombre, descripcion: f.descripcion, id: f.id, _kind: "especial", fecha }));
  }

  // Días especiales de toda la semana (lunes a domingo), usado para el resumen del lunes
  function especialesDeLaSemana(lunes) {
    const dias = Array.from({ length: 7 }, (_, i) => addDays(lunes, i));
    return dias.flatMap(f => especialesDelDia(f));
  }

  // ── Auto-bloqueo de feriados nacionales ──────────────────────────────────
  // Crea automáticamente un bloqueo real (🔒 AGENDA BLOQUEADA) para cada
  // profesional en cada feriado nacional (año actual y siguiente, desde hoy
  // en adelante), si todavía no existe uno cargado para esa fecha.
  const feriadosIntentadosRef = useRef(new Set());
  const feriadosLimpiadosRef = useRef(new Set());
  const { ajustes: feriadosAjustes, cargado: feriadosCargados } = useFeriadosAjustes();
  useEffect(() => {
    // Esperamos a tener los ajustes manuales (feriados habilitados/agregados) para no crear bloqueos de más
    if (!data.turnos || !feriadosCargados) return;
    const hoy = today();
    const anioActual = new Date().getFullYear();
    const feriados = [...new Set([...getFeriadosArgentina(anioActual, feriadosAjustes), ...getFeriadosArgentina(anioActual + 1, feriadosAjustes)])]
      .filter(f => f >= hoy);
    const setFeriados = new Set(feriados);

    let excluidos = [];
    try { excluidos = JSON.parse(localStorage.getItem("sonara_feriados_excluidos") || "[]"); } catch (e) { /* ignore */ }

    const faltantes = [];
    for (const fecha of feriados) {
      for (const prof of PROFESIONALES) {
        const key = `${fecha}|${prof.key}`;
        if (feriadosIntentadosRef.current.has(key)) continue;
        if (excluidos.includes(key)) continue;
        const yaExiste = data.turnos.some(t => t.fecha === fecha && t.profesional === prof.key && t.estado === "bloqueado");
        if (!yaExiste) faltantes.push({ fecha, prof: prof.key, key });
      }
    }

    // Bloqueos automáticos de fechas que ya no son feriado (feriado trasladado o habilitado para atender)
    const sobrantes = data.turnos.filter(t =>
      t.notas === "feriado-auto" && t.estado === "bloqueado" && t.fecha >= hoy &&
      !setFeriados.has(t.fecha) && !feriadosLimpiadosRef.current.has(t.id)
    );

    if (faltantes.length === 0 && sobrantes.length === 0) return;

    faltantes.forEach(f => feriadosIntentadosRef.current.add(f.key));
    sobrantes.forEach(t => {
      feriadosLimpiadosRef.current.add(t.id);
      // si después se vuelve a marcar como feriado, que se pueda recrear
      feriadosIntentadosRef.current.delete(`${t.fecha}|${t.profesional}`);
    });
    (async () => {
      for (const t of sobrantes) {
        try { await db.eliminarTurno(t.id, { sinUndo: true }); }
        catch (e) { console.error("Error quitando bloqueo de feriado:", e); }
      }
      for (const f of faltantes) {
        try {
          await db.agregarTurno({
            fecha: f.fecha,
            hora: "08:00",
            hora_fin: "20:00",
            motivo: "🔒 BLOQUEADO: Feriado nacional",
            profesional: f.prof,
            estado: "bloqueado",
            notas: "feriado-auto",
          }, { sinUndo: true });
        } catch (e) { console.error("Error creando bloqueo de feriado:", e); }
      }
    })();
  }, [data.turnos, db, feriadosAjustes, feriadosCargados]);

  // Insumos desde agenda
  const [mostrarInsumos, setMostrarInsumos] = useState(false);
  const [insumoFormT, setInsumoFormT] = useState({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
  const [insumoActualT, setInsumoActualT] = useState(insumoVacio());

  const pacientes = data.pacientes;
  const diasSemana = Array.from({ length: 6 }, (_, i) => addDays(semanaBase, i));

  const SLOT_H_DIA = 52;
  const SLOT_H_SEM = 48;
  const HORA_INICIO = 8;
  const HORA_FIN = 20;
  const TOTAL_SLOTS = (HORA_FIN - HORA_INICIO) * 2;
  const HORAS = Array.from({ length: TOTAL_SLOTS + 1 }, (_, i) => {
    const h = HORA_INICIO + Math.floor(i / 2);
    const m = i % 2 === 0 ? "00" : "30";
    return `${String(h).padStart(2,"0")}:${m}`;
  });

  const semanaLabel = (() => {
    const fin = addDays(semanaBase, 5);
    return parseInt(semanaBase.split("-")[1]) === parseInt(fin.split("-")[1])
      ? `${numDia(semanaBase)} – ${numDia(fin)} ${mesCorto(fin)}`
      : `${numDia(semanaBase)} ${mesCorto(semanaBase)} – ${numDia(fin)} ${mesCorto(fin)}`;
  })();

  // ── Obtener todas las entradas de una fecha (turnos + recordatorios) ─────────
  // Check if hora is within disponibilidad for a profesional on a date
  function isDisponible(fecha, hora, profKey) {
    const conf = getDispEfectiva(fecha, profKey);
    if (conf === null && getDisp(profKey, new Date(fecha+"T12:00:00").getMonth()+1, new Date(fecha+"T12:00:00").getFullYear())?.length === 0) return null;
    if (!conf) return false;
    const horaMin = horaAMin(hora);
    return franjasDeConf(conf).some(fr => horaMin >= horaAMin(fr.horaDesde || "08:00") && horaMin < horaAMin(fr.horaHasta || "18:00"));
  }

  // Check if a date has any disponibilidad configured
  function getDispDia(fecha, profKey) {
    const d = new Date(fecha + "T12:00:00");
    const diaSemana = d.getDay() === 0 ? 6 : d.getDay() - 1;
    const mes = d.getMonth() + 1;
    const anio = d.getFullYear();
    const disp = getDisp(profKey, mes, anio);
    if (!disp || disp.length === 0) return null;
    return disp.find(x => x.dia === DIAS_SEMANA[diaSemana]) || null;
  }

  function entradasDia(fecha) {
    const turnos = data.turnos.filter(t => t.fecha === fecha && (mostrarCancelados || !ESTADOS_OCULTOS.includes(t.estado) || (t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado"));
    const recs = data.recordatorios.filter(r => r.fecha === fecha && !r.completado);
    const todas = [
      ...turnos.map(t => ({ ...t, _kind: ((t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado") ? "bloqueo" : "turno" })),
      ...recs.map(r => ({ ...r, _kind: "recordatorio", hora: r.hora || "08:00" })),
    ];
    if (!todasVisibles) {
      return todas.filter(e => e._kind === "recordatorio" || verProf(e.profesional || PROFESIONALES[0].key));
    }
    return todas;
  }

  // entradas sin recordatorios (para la grilla)
  function entradasDiaSinRecs(fecha) {
    return entradasDia(fecha).filter(e => e._kind !== "recordatorio");
  }

  // ── Color de entrada ──────────────────────────────────────────────────────────
  function getColor(entrada) {
    // Visitas/reuniones: siempre amarillo (salvo que se haya elegido otro color a mano)
    if (entrada._kind !== "bloqueo" && entrada._kind !== "recordatorio" && !entrada.paciente_id
        && (!entrada.color_custom || entrada.color_custom === TIPOS_ENTRADA.visita.color)
        && detectarTipoEntrada(entrada) === "visita")
      return { color: TIPOS_ENTRADA.visita.color, bg: TIPOS_ENTRADA.visita.bg };
    if (entrada.color_custom) return { color: entrada.color_custom, bg: entrada.color_custom + "22" };
    if (entrada._kind === "bloqueo") return { color: "#991B1B", bg: "#FEE2E2" };
    if (entrada._kind === "recordatorio") return { color: "#6B7280", bg: "#F3F4F6" };
    // turno: por motivo/practica
    return colorPorMotivo(entrada.practicas, entrada.motivo);
  }

  function pacNombre(id) {
    const p = pacientes.find(p => p.id === id);
    return p ? `${p.apellido} ${p.nombre}` : "Sin paciente";
  }

  // ── Abrir modal nueva entrada ─────────────────────────────────────────────────
  function abrirNueva(fecha, hora) {
    setTipoEntrada("turno");
    setColorEntrada("");
    setFormEntrada({ fecha, hora, hora_fin: calcularHoraFin(hora, ""), paciente_id: "", busqueda: "", titulo: "", motivo: "", practicas: [], profesional: "", notas: "", estado: "pendiente" });
    setModalEntrada({ fecha, hora });
    setMostrarInsumos(false);
  }

  function detectarTipoEntrada(entrada) {
    const kind = entrada._kind || "turno";
    if (kind === "recordatorio") return "recordatorio";
    if (kind === "bloqueo") return "bloqueo";
    // Detectar visita: sin paciente y motivo incluye visita/reunión, o titulo tiene visita
    const textoVisita = normalizar([entrada.motivo, entrada.titulo, Array.isArray(entrada.practicas) ? entrada.practicas.join(" ") : ""].join(" "));
    if (!entrada.paciente_id && (textoVisita.includes("visita") || textoVisita.includes("reunion"))) return "visita";
    // También si tiene color_custom y sin paciente puede ser visita
    if (!entrada.paciente_id && entrada.color_custom && kind === "turno") return "visita";
    return "turno";
  }

  function abrirEditar(entrada) {
    const tipo = detectarTipoEntrada(entrada);
    setTipoEntrada(tipo);
    setColorEntrada(entrada.color_custom || "");
    if (tipo === "recordatorio") {
      setFormEntrada({ ...entrada, titulo: entrada.titulo || "", hora: (entrada.hora||"08:00").slice(0,5), notas: entrada.descripcion || "" });
    } else if (tipo === "visita") {
      setFormEntrada({
        ...entrada,
        titulo: entrada.titulo || entrada.motivo || (Array.isArray(entrada.practicas) && entrada.practicas[0]) || "",
        motivo: entrada.motivo || "",
        practicas: Array.isArray(entrada.practicas) ? entrada.practicas : [],
      });
    } else if (tipo === "bloqueo") {
      setFormEntrada({
        ...entrada,
        titulo: entrada.titulo || (entrada.motivo || "").replace("🔒 BLOQUEADO: ", ""),
      });
    } else {
      setFormEntrada({ ...entrada, practicas: Array.isArray(entrada.practicas) ? entrada.practicas : (entrada.motivo ? [entrada.motivo] : []) });
    }
    setModalEntrada({ editando: entrada });
    setMostrarInsumos(false);
  }

  function cerrarModal() {
    setModalEntrada(null);
    setMostrarInsumos(false);
    setMostrarNuevoPacEntrada(false);
    setBusquedaEntrada("");
    setFormNuevoPac(FORM_PAC_VACIO);
    setInsumoFormT({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
  }

  // ── Guardar entrada ───────────────────────────────────────────────────────────
  async function guardarEntrada() {
    if (!formEntrada.fecha || (tipoEntrada !== "recordatorio" && !formEntrada.hora)) return alert("Completá fecha y hora.");
    setSaving(true);
    try {
      const esNueva = !modalEntrada?.editando;
      const colorFinal = colorEntrada || (tipoEntrada === "visita" ? TIPOS_ENTRADA.visita.color : null);
      const estadoFinal = tipoEntrada === "bloqueo" ? "bloqueado" : (formEntrada.estado || "pendiente");
      const esOculto = ESTADOS_OCULTOS.includes(estadoFinal);

      if (tipoEntrada === "recordatorio") {
        if (!formEntrada.titulo) return alert("Escribí un título.");
        const rec = {
          titulo: formEntrada.titulo,
          fecha: formEntrada.fecha,
          hora: formEntrada.hora || null,
          tipo: "seguimiento",
          paciente_id: formEntrada.paciente_id || null,
          descripcion: formEntrada.notas || "",
          completado: false,
          momento: "antes",
        };
        if (esNueva) {
          const fechas = fechasRepeticion(formEntrada.fecha, formEntrada.repetir || "", formEntrada.repetir_hasta || "");
          if (fechas.length > 1) {
            const serie_id = `serie_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            await db.agregarRecordatoriosSerie(fechas.map(f => ({ ...rec, fecha: f, serie_id })));
          } else {
            await db.agregarRecordatorio(rec);
          }
        } else {
          const original = modalEntrada.editando;
          await db.actualizarRecordatorio({ ...rec, id: original.id, completado: original.completado || false, serie_id: original.serie_id });
          if (original.serie_id) {
            const siguientes = data.recordatorios.filter(r => r.serie_id === original.serie_id && r.id !== original.id && r.fecha > original.fecha && !r.completado);
            if (siguientes.length && window.confirm(`Este recordatorio se repite. ¿Aplicar los cambios (título, paciente y notas) también a las ${siguientes.length} repeticiones siguientes?`)) {
              await db.actualizarRecordatoriosSerie(siguientes.map(r => r.id), {
                titulo: rec.titulo, paciente_id: rec.paciente_id, descripcion: rec.descripcion, momento: rec.momento,
              });
            }
          }
        }

      } else {
        // turno o bloqueo
        if (tipoEntrada === "bloqueo") {
          if (!formEntrada.profesional) return alert("Seleccioná a quién bloquear.");
          if (haySolapamientoBloqueo(formEntrada.fecha, formEntrada.profesional, formEntrada.hora, formEntrada.hora_fin, modalEntrada?.editando?.id)) {
            return alert("⚠️ Ese horario se superpone con otro bloqueo ya existente para esa profesional. Elegí un horario que no se solape.");
          }
        }
        const turno = {
          fecha: formEntrada.fecha,
          hora: formEntrada.hora,
          hora_fin: formEntrada.hora_fin || "",
          paciente_id: tipoEntrada === "bloqueo" ? null : (formEntrada.paciente_id || null),
          motivo: tipoEntrada === "bloqueo"
            ? `🔒 BLOQUEADO: ${formEntrada.titulo || "Bloqueo"}`
            : (Array.isArray(formEntrada.practicas) && formEntrada.practicas.length > 0 ? formEntrada.practicas.join(", ") : formEntrada.titulo || formEntrada.motivo || ""),
          practicas: tipoEntrada === "bloqueo" ? [] : (Array.isArray(formEntrada.practicas) ? [...formEntrada.practicas] : []),
          profesional: formEntrada.profesional || "",
          estado: tipoEntrada === "bloqueo" ? "bloqueado" : (formEntrada.estado || "pendiente"),
          notas: formEntrada.notas || "",
          color_custom: colorFinal,
          creado_por: usuario?.nombre || "",
        };

        if (tipoEntrada === "visita") {
          const profs = Array.isArray(formEntrada.profsVisita) ? formEntrada.profsVisita
            : formEntrada.profesional === "ambas" ? PROFESIONALES.map(p => p.key)
            : formEntrada.profesional ? [formEntrada.profesional] : [];
          const [primera, ...resto] = profs.length ? profs : [""];
          if (esNueva) await db.agregarTurno({ ...turno, profesional: primera });
          else await db.actualizarTurno({ ...turno, profesional: primera, id: modalEntrada.editando.id });
          await Promise.all(resto.map(k => db.agregarTurno({ ...turno, profesional: k })));
        } else if (tipoEntrada === "bloqueo" && formEntrada.profesional === "ambas") {
          await Promise.all(PROFESIONALES.map(p => db.agregarTurno({ ...turno, profesional: p.key })));
        } else if (esNueva) {
          await db.agregarTurno(turno);
        } else {
          // Siempre actualizar el turno (no eliminar)
          await db.actualizarTurno({ ...turno, id: modalEntrada.editando.id });
          // Si es cancelado/suspendido: registrar en HC también
          if (esOculto && formEntrada.paciente_id) {
            const practicasTexto = Array.isArray(formEntrada.practicas) && formEntrada.practicas.length > 0
              ? formEntrada.practicas.join(", ") : (formEntrada.motivo || "Consulta");
            await db.agregarEntradaHC(formEntrada.paciente_id, {
              fecha: formEntrada.fecha,
              tipo: estadoFinal === "suspendido" ? "Turno suspendido" : "Turno cancelado",
              descripcion: `${practicasTexto} · ${formEntrada.hora?.slice(0,5)}${formEntrada.hora_fin ? `–${formEntrada.hora_fin.slice(0,5)}` : ""} · ${estadoFinal === "suspendido" ? "Suspendido" : "Cancelado"}${formEntrada.notas ? `. ${formEntrada.notas}` : ""}`,
              profesional: formEntrada.profesional || "",
            });
          }
          // Si es realizado: registrar en HC
          if (estadoFinal === "realizado" && formEntrada.paciente_id) {
            const practicasHC = Array.isArray(formEntrada.hcPracticas) && formEntrada.hcPracticas.length > 0
              ? formEntrada.hcPracticas : (Array.isArray(formEntrada.practicas) ? formEntrada.practicas : []);
            await db.agregarEntradaHC(formEntrada.paciente_id, {
              fecha: formEntrada.fecha,
              tipo: practicasHC.join(", ") || "Consulta",
              descripcion: formEntrada.hcDescripcion || `${practicasHC.join(", ")} · ${formEntrada.hora?.slice(0,5)}`,
              profesional: formEntrada.profesional || "",
            });
          }
        }
      }
      cerrarModal();
    } finally { setSaving(false); }
  }

  // Si se borra un bloqueo generado automáticamente por feriado, lo recordamos
  // para no volver a crearlo en este navegador (por si ese día la clínica sí atiende).
  function marcarFeriadoExcluido(turno) {
    if (!turno || turno.notas !== "feriado-auto") return;
    try {
      const key = "sonara_feriados_excluidos";
      const actuales = JSON.parse(localStorage.getItem(key) || "[]");
      const nueva = `${turno.fecha}|${turno.profesional}`;
      if (!actuales.includes(nueva)) localStorage.setItem(key, JSON.stringify([...actuales, nueva]));
    } catch (e) { /* localStorage no disponible */ }
  }

  // Elimina un recordatorio; si es parte de una serie, ofrece borrar también las siguientes.
  async function eliminarRecConSerie(r, yaConfirmado = false) {
    if (!yaConfirmado && !window.confirm("¿Eliminar este recordatorio?")) return;
    const siguientes = r.serie_id
      ? data.recordatorios.filter(x => x.serie_id === r.serie_id && x.id !== r.id && x.fecha > r.fecha)
      : [];
    if (siguientes.length && window.confirm(`Este recordatorio se repite. ¿Eliminar también las ${siguientes.length} repeticiones siguientes?\n\nAceptar = sí, todas · Cancelar = solo este`)) {
      await db.eliminarRecordatoriosSerie([r.id, ...siguientes.map(x => x.id)]);
    } else {
      await db.eliminarRecordatorio(r.id);
    }
  }

  async function eliminarEntrada(entrada) {
    if (!window.confirm("¿Eliminar esta entrada?")) return;
    if (entrada._kind === "recordatorio") await eliminarRecConSerie(entrada, true);
    else { marcarFeriadoExcluido(entrada); await db.eliminarTurno(entrada.id); }
  }

  // ── Layout para grilla ────────────────────────────────────────────────────────
  function entradaLayout(e, slotH) {
    const inicio = horaAMin(e.hora);
    const fin = e.hora_fin ? horaAMin(e.hora_fin) : inicio + 30;
    const top = (inicio - HORA_INICIO * 60) / 30 * slotH;
    const height = Math.max((fin - inicio) / 30 * slotH, slotH);
    return { top, height };
  }

  function asignarCols(entradas) {
    const sorted = [...entradas].sort((a,b) => horaAMin(a.hora) - horaAMin(b.hora));
    const colFin = [];
    const withCols = sorted.map(e => {
      const ini = horaAMin(e.hora);
      const fin = e.hora_fin ? horaAMin(e.hora_fin) : ini + 30;
      let col = 0;
      while (colFin[col] !== undefined && colFin[col] > ini) col++;
      colFin[col] = fin;
      return { ...e, _col: col };
    });
    return withCols.map(e => {
      const ini = horaAMin(e.hora);
      const fin = e.hora_fin ? horaAMin(e.hora_fin) : ini + 30;
      const concurrent = withCols.filter(u => {
        const ui = horaAMin(u.hora); const uf = u.hora_fin ? horaAMin(u.hora_fin) : ui + 30;
        return ui < fin && uf > ini;
      });
      return { ...e, _totalCols: concurrent.length };
    });
  }

  // ── Render entrada (chip) ─────────────────────────────────────────────────────
  function ChipEntrada({ entrada, slotH, col, totalCols, onEdit, onDelete }) {
    const { top, height } = entradaLayout(entrada, slotH);
    const cm = getColor(entrada);
    const pct = 100 / Math.max(totalCols, 1);
    const esBloqueo = entrada._kind === "bloqueo";
    const esRec = entrada._kind === "recordatorio";
    const pac = !esRec && !esBloqueo ? pacientes.find(p => p.id === entrada.paciente_id) : null;

    const esVisita = !pac && !esBloqueo && !esRec && detectarTipoEntrada(entrada) === "visita";

    const esRecCompletado = esRec && entrada.completado;

    const displayName = esRec
      ? `${esRecCompletado ? "✓ " : ""}${entrada.titulo}`
      : esBloqueo
      ? (entrada.profesional || "Bloqueado")
      : esVisita
      ? (entrada.motivo || entrada.titulo || "Visita / Reunión")
      : (pac ? `${pac.apellido} ${pac.nombre}` : entrada.motivo || "Sin paciente");

    const displaySub = esRec ? "🔔 Recordatorio" : esBloqueo
      ? (entrada.motivo||"").replace("🔒 BLOQUEADO: ","")
      : (Array.isArray(entrada.practicas) && entrada.practicas.length > 0 ? entrada.practicas[0] : entrada.motivo || "");

    return (
      <div style={{
        position: "absolute",
        top: top + 1,
        left: `${col * pct}%`,
        width: `calc(${pct}% - 2px)`,
        height: height - 2,
        background: esBloqueo
          ? "repeating-linear-gradient(45deg,#FEE2E2,#FEE2E2 5px,#fff 5px,#fff 10px)"
          : cm.bg,
        border: `1.5px solid ${cm.color}`,
        borderRadius: 7,
        overflow: "hidden",
        cursor: "pointer",
        boxSizing: "border-box",
        zIndex: 4,
        opacity: esRecCompletado ? 0.55 : 1,
      }}>
        <div onClick={onEdit} style={{ position: "absolute", top: 2, left: 3, right: 20, bottom: 2, overflow: "hidden" }}>
          <div style={{ fontSize: 9, fontWeight: 800, color: cm.color, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {entrada.hora?.slice(0,5)}{entrada.hora_fin ? `–${entrada.hora_fin.slice(0,5)}` : ""}
            {entrada.profesional && ` · ${(PROFESIONALES.find(p => entrada.profesional.includes(p.apellido))?.short) || entrada.profesional}`}
          </div>
          <div style={{ fontSize: 10, fontWeight: 700, color: esRecCompletado ? "#9CA3AF" : "#1a1a2e", lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textDecoration: esRecCompletado ? "line-through" : "none" }}>
            {displayName}
          </div>
          <div style={{ fontSize: 9, color: cm.color, opacity: 0.85, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {displaySub}
          </div>
        </div>
        <button onClick={e => { e.stopPropagation(); onDelete(); }}
          style={{ position: "absolute", top: 2, right: 2, background: "rgba(255,255,255,0.8)", border: "none", borderRadius: 3, width: 14, height: 14, fontSize: 9, cursor: "pointer", color: "#DC2626", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}>×</button>
      </div>
    );
  }

  // ── Grilla horaria (reutilizable para día y semana) ──────────────────────────
  function GrillaHoraria({ fecha, entradas, slotH, width = "100%", profKey = null }) {
    const totalHeight = TOTAL_SLOTS * slotH;
    const conCols = asignarCols(entradas);
    // Calc where disponibilidad starts and ends
    const finDisp = profKey ? getFinDisponibilidad(fecha, profKey) : null;
    const inicioDisp = profKey ? getInicioDisponibilidad(fecha, profKey) : null;
    const finDispTop = finDisp ? (horaAMin(finDisp) - HORA_INICIO * 60) / 30 * slotH : null;
    const inicioDispTop = inicioDisp ? (horaAMin(inicioDisp) - HORA_INICIO * 60) / 30 * slotH : null;

    return (
      <div style={{ position: "relative", height: totalHeight, width }}>
        {/* Línea inicio de disponibilidad */}
        {inicioDispTop !== null && inicioDispTop > 0 && (
          <div style={{ position: "absolute", top: inicioDispTop, left: 0, right: 0, height: 2, background: "#1a6b6b", zIndex: 10, opacity: 0.6 }}>
            <span style={{ position: "absolute", left: 4, top: -10, fontSize: 9, fontWeight: 700, color: "#1a6b6b", background: "#fff", padding: "0 4px", borderRadius: 4 }}>
              inicio {inicioDisp?.slice(0,5)}
            </span>
          </div>
        )}
        {/* Línea fin de disponibilidad */}
        {finDispTop !== null && (
          <div style={{ position: "absolute", top: finDispTop, left: 0, right: 0, height: 2, background: "#1a6b6b", zIndex: 10, opacity: 0.6 }}>
            <span style={{ position: "absolute", right: 4, top: -10, fontSize: 9, fontWeight: 700, color: "#1a6b6b", background: "#fff", padding: "0 4px", borderRadius: 4 }}>
              fin {finDisp?.slice(0,5)}
            </span>
          </div>
        )}
        {/* Líneas de fondo con color disponibilidad */}
        {HORAS.map((h, i) => {
          const esM = i % 2 !== 0;
          // Determine background based on disponibilidad
          let bgBase = esM ? "#FAFAFA" : "#fff";
          let bgHover = "#EEF2FF";
          if (profKey) {
            const disp = isDisponible(fecha, h, profKey);
            if (disp === true) {
              bgBase = esM ? "#D4F4D4" : "#BFEFBF"; // verde mas contrastado
              bgHover = "#D0F0D0";
            } else if (disp === false) {
              bgBase = esM ? "#D1D1D1" : "#C4C4C4"; // gris mas contrastado
              bgHover = "#DCDCDC";
            }
          }
          return (
            <div key={h} style={{ position: "absolute", top: i * slotH, left: 0, right: 0, height: slotH,
              borderBottom: `1px solid ${esM ? "#F5F5F5" : "#E5E7EB"}`,
              background: bgBase, zIndex: 1 }}
              onClick={() => abrirNueva(fecha, h)}
              onMouseEnter={e => { if (!e.target.closest('[data-entrada]')) e.currentTarget.style.background = bgHover; }}
              onMouseLeave={e => { e.currentTarget.style.background = bgBase; }}
            />
          );
        })}
        {/* Entradas */}
        {conCols.map(e => (
          <ChipEntrada key={e._kind + e.id} entrada={e} slotH={slotH}
            col={e._col || 0} totalCols={e._totalCols || 1}
            onEdit={() => abrirEditar(e)}
            onDelete={() => eliminarEntrada(e)}
          />
        ))}
      </div>
    );
  }

  // ── Columna de horas ─────────────────────────────────────────────────────────

  // ── Recordatorios al pie (estilo Google Calendar) ────────────────────────────
  function RecordatoriosBloque({ fecha, momento, alturaFija }) {
    const recs = data.recordatorios.filter(r => r.fecha === fecha && "antes" === momento);
    const esAntes = momento === "antes";
    if (alturaFija === 0) return null;

    return (
      <div style={{
        height: alturaFija,
        overflow: "hidden",
        padding: recs.length > 0 ? "4px 6px 4px" : 0,
        background: esAntes ? "#FFFBEB" : "#F9FAFB",
        borderTop: esAntes ? "none" : "2px dashed #E5E7EB",
        borderBottom: esAntes ? "2px dashed #FDE68A" : "none",
        position: "relative",
        zIndex: 6,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        width: "100%",
      }}>
        {recs.length > 0 && (
          <div style={{ fontSize: 8, fontWeight: 700, color: esAntes ? "#B45309" : "#9CA3AF", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 3, paddingLeft: 2, flexShrink: 0 }}>
            {esAntes ? "☀️ Antes" : "🌙 Al terminar"}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 2, overflowY: "auto", flex: 1, minHeight: 0, minWidth: 0 }}>
          {recs.sort((a,b) => (a.completado === b.completado ? 0 : a.completado ? 1 : -1) || (a.titulo||"").localeCompare(b.titulo||"")).map(r => (
            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 5px", borderRadius: 4, background: r.completado ? "#F3F4F6" : "#fff", border: `1px solid ${esAntes && !r.completado ? "#FDE68A" : "#E5E7EB"}`, height: 18, flexShrink: 0, minWidth: 0, width: "100%", boxSizing: "border-box", cursor: "pointer", opacity: r.completado ? 0.6 : 1 }}
              onClick={() => abrirEditar({ ...r, _kind: "recordatorio" })}>
              <input type="checkbox" checked={r.completado} onClick={e => e.stopPropagation()} onChange={async () => { await db.actualizarRecordatorio({ ...r, completado: !r.completado }); }}
                style={{ width: 10, height: 10, cursor: "pointer", accentColor: "#059669", flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0, fontSize: 10, fontWeight: 600, color: r.completado ? "#9CA3AF" : "#374151", textDecoration: r.completado ? "line-through" : "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {r.completado && "✓ "}{r.titulo}
              </div>
              <button type="button" onClick={e => { e.stopPropagation(); eliminarRecConSerie(r); }}
                style={{ background: "none", border: "none", color: "#D1D5DB", cursor: "pointer", fontSize: 11, padding: 0, flexShrink: 0, lineHeight: 1 }}>×</button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function RecordatoriosPie({ fecha, profKeys }) {
    const recs = data.recordatorios.filter(r => r.fecha === fecha && !r.completado);
    if (recs.length === 0) return null;

    // Agrupar por profesional (o general)
    const grupos = profKeys || ["general"];

    return (
      <div style={{ borderTop: "2px dashed #E5E7EB", padding: "8px 8px 10px", background: "#F9FAFB" }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8, paddingLeft: 2 }}>
          🔔 Recordatorios del día
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {recs.sort((a,b) => (a.hora||"").localeCompare(b.hora||"")).map(r => (
            <div key={r.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "6px 8px", borderRadius: 7, background: "#fff", border: "1px solid #E5E7EB", boxShadow: "0 1px 3px rgba(0,0,0,0.04)", cursor: "pointer" }}
              onClick={() => abrirEditar({ ...r, _kind: "recordatorio" })}>
              <input type="checkbox" checked={r.completado} onClick={e => e.stopPropagation()} onChange={async () => { await db.actualizarRecordatorio({ ...r, completado: true }); }}
                style={{ width: 15, height: 15, cursor: "pointer", accentColor: "#6B7280", flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#374151", lineHeight: 1.4, wordBreak: "break-word" }}>
                  {r.hora ? <span style={{ color: "#9CA3AF", marginRight: 4, fontSize: 11 }}>{r.hora.slice(0,5)}</span> : null}{r.titulo}
                </div>
                {r.descripcion && <div style={{ fontSize: 11, color: "#9CA3AF", marginTop: 2, lineHeight: 1.4, wordBreak: "break-word" }}>{r.descripcion}</div>}
                {r.paciente_id && (() => { const p = data.pacientes.find(x => x.id === r.paciente_id); return p ? <div style={{ fontSize: 10, color: "#6B7280", marginTop: 1 }}>👤 {p.apellido}, {p.nombre}</div> : null; })()}
              </div>
              <button type="button" onClick={e => { e.stopPropagation(); eliminarRecConSerie(r); }}
                style={{ background: "none", border: "none", color: "#D1D5DB", cursor: "pointer", fontSize: 14, padding: 0, flexShrink: 0, lineHeight: 1 }}>×</button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Verifica si un bloqueo nuevo/editado se solapa con otro bloqueo existente ──
  function haySolapamientoBloqueo(fecha, profesional, hora, horaFin, excluirId) {
    const desde = horaAMin(hora);
    const hasta = horaFin ? horaAMin(horaFin) : desde + 30;
    const profsAfectados = profesional === "ambas" ? PROFESIONALES.map(p => p.key) : [profesional];
    return data.turnos.some(t => {
      if (t.id === excluirId) return false;
      if (t.fecha !== fecha) return false;
      if (t.estado !== "bloqueado") return false;
      if (!profsAfectados.includes(t.profesional)) return false;
      const tDesde = horaAMin(t.hora);
      const tHasta = t.hora_fin ? horaAMin(t.hora_fin) : tDesde + 30;
      return desde < tHasta && tDesde < hasta;
    });
  }

  // ── Calcular fin e inicio de disponibilidad para una fecha ──────────────────
  function getDispEfectiva(fecha, profKey) {
    const d = new Date(fecha + "T12:00:00");
    const diaSemana = d.getDay() === 0 ? 6 : d.getDay() - 1;
    const mes = d.getMonth() + 1;
    const anio = d.getFullYear();
    const disp = getDisp(profKey, mes, anio);
    if (!disp || disp.length === 0) return null;
    // Check date-specific exception first
    const excepcion = disp.find(x => x.fecha === fecha);
    if (excepcion) return excepcion.activo ? excepcion : null;
    const diaConf = disp.find(x => x.dia === DIAS_SEMANA[diaSemana]);
    if (!diaConf || !diaConf.activo) return null;
    return diaConf;
  }

  function getFinDisponibilidad(fecha, profKey) {
    const conf = getDispEfectiva(fecha, profKey);
    if (!conf) return null;
    const franjas = franjasDeConf(conf);
    return franjas.reduce((max, fr) => !max || horaAMin(fr.horaHasta) > horaAMin(max) ? fr.horaHasta : max, null);
  }

  function getInicioDisponibilidad(fecha, profKey) {
    const conf = getDispEfectiva(fecha, profKey);
    if (!conf) return null;
    const franjas = franjasDeConf(conf);
    return franjas.reduce((min, fr) => !min || horaAMin(fr.horaDesde) < horaAMin(min) ? fr.horaDesde : min, null);
  }

  function ColumnaHoras({ slotH }) {
    const totalHeight = TOTAL_SLOTS * slotH;
    return (
      <div style={{ width: 44, flexShrink: 0, position: "relative", height: totalHeight, background: "#F8FAFC", borderRight: "1.5px solid #E5E7EB" }}>
        {HORAS.map((h, i) => {
          const esM = i % 2 !== 0;
          return (
            <div key={h} style={{ position: "absolute", top: i * slotH, left: 0, right: 0, height: slotH,
              borderBottom: `1px solid ${esM ? "#F0F0F0" : "#E5E7EB"}`, background: esM ? "#FAFAFA" : "#F8FAFC",
              display: "flex", alignItems: "flex-start", justifyContent: "flex-end", paddingRight: 6, paddingTop: 3 }}>
              {!esM && <span style={{ fontSize: 10, fontWeight: 700, color: "#aaa" }}>{h}</span>}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div>
      {/* ── Barra de control ─────────────────────────────────────────────────── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {/* Vistas */}
          <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 9, padding: 3 }}>
            {[["dia","Día"],["semana","Semana"],["todos","Agenda"]].map(([v, l]) => (
              <button key={v} type="button" onClick={() => setVista(v)} style={{ background: vista === v ? "#1a6b6b" : "transparent", color: vista === v ? "#fff" : "#555", border: "none", borderRadius: 7, padding: "6px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{l}</button>
            ))}
          </div>
          {/* Navegación */}
          {vista === "dia" && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button type="button" onClick={() => setFiltroFecha(addDays(filtroFecha, -1))} style={{ ...btnSecondary, padding: "6px 10px" }}>‹</button>
              <input type="date" value={filtroFecha} onChange={e => setFiltroFecha(e.target.value)} style={{ ...inputStyle, width: "auto" }} />
              <button type="button" onClick={() => setFiltroFecha(addDays(filtroFecha, 1))} style={{ ...btnSecondary, padding: "6px 10px" }}>›</button>
              <button type="button" onClick={() => setFiltroFecha(today())} style={{ ...btnSecondary, padding: "6px 10px", fontSize: 12 }}>Hoy</button>
            </div>
          )}
          {vista === "semana" && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button type="button" onClick={() => setSemanaBase(addDays(semanaBase, -7))} style={{ ...btnSecondary, padding: "6px 10px", fontSize: 16 }}>‹</button>
              <span style={{ fontSize: 13, fontWeight: 600, minWidth: 110, textAlign: "center" }}>{semanaLabel}</span>
              <button type="button" onClick={() => setSemanaBase(addDays(semanaBase, 7))} style={{ ...btnSecondary, padding: "6px 10px", fontSize: 16 }}>›</button>
              <button type="button" onClick={() => setSemanaBase(getLunes(today()))} style={{ ...btnSecondary, padding: "6px 10px", fontSize: 12 }}>Hoy</button>
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          {/* Filtros: profesional + cancelados */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 8, padding: 3 }}>
              <button type="button" onClick={mostrarTodasProfs} style={{
                background: todasVisibles ? "#1a6b6b" : "transparent",
                color: todasVisibles ? "#fff" : "#555",
                border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer"
              }}>Todas</button>
              {PROFESIONALES.map(p => {
                const activo = verProf(p.key);
                return (
                  <button key={p.key} type="button" onClick={() => toggleProfVisible(p.key)}
                    title={activo ? `Ocultar ${p.label}` : `Mostrar ${p.label}`}
                    style={{
                      background: activo && !todasVisibles ? "#1a6b6b" : "transparent",
                      color: activo ? (todasVisibles ? "#555" : "#fff") : "#AAA",
                      border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer",
                      display: "flex", alignItems: "center", gap: 4
                    }}>
                    <span style={{ fontSize: 10 }}>{activo ? "☑" : "☐"}</span>{p.label}
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 8, padding: 3 }}>
              <button type="button" onClick={() => setMostrarCancelados(false)} style={{ background: !mostrarCancelados ? "#1a6b6b" : "transparent", color: !mostrarCancelados ? "#fff" : "#555", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Sin cancelados</button>
              <button type="button" onClick={() => setMostrarCancelados(true)} style={{ background: mostrarCancelados ? "#1a6b6b" : "transparent", color: mostrarCancelados ? "#fff" : "#555", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Todos</button>
            </div>
          </div>
          {/* Leyenda tipos */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {Object.entries(TIPOS_ENTRADA).map(([k, v]) => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: v.color }}>
                <div style={{ width: 10, height: 10, borderRadius: 2, background: v.bg, border: `1.5px solid ${v.color}` }} />
                {v.label}
              </div>
            ))}

          </div>
        </div>
      </div>

      {/* ── Vista DÍA ─────────────────────────────────────────────────────────── */}
      {vista === "dia" && (() => {
        const recsAntesDia = data.recordatorios.filter(r => r.fecha === filtroFecha && true).sort((a,b) => (a.completado === b.completado ? 0 : a.completado ? 1 : -1));
        const recsDespuesDia = data.recordatorios.filter(r => r.fecha === filtroFecha && false).sort((a,b) => (a.completado === b.completado ? 0 : a.completado ? 1 : -1));
        const ItemRec = ({ r }) => (
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 9px", borderRadius: 7, background: r.completado ? "#F3F4F6" : "#fff", border: "1px solid #E5E7EB", cursor: "pointer", opacity: r.completado ? 0.6 : 1 }}
            onClick={() => abrirEditar({ ...r, _kind: "recordatorio" })}>
            <input type="checkbox" checked={r.completado} onClick={e => e.stopPropagation()} onChange={async () => { await db.actualizarRecordatorio({ ...r, completado: !r.completado }); }}
              style={{ width: 13, height: 13, cursor: "pointer", accentColor: "#059669", flexShrink: 0 }} />
            <span style={{ fontSize: 12, fontWeight: 600, color: r.completado ? "#9CA3AF" : "#374151", textDecoration: r.completado ? "line-through" : "none" }}>{r.completado && "✓ "}{r.titulo}</span>
            {r.paciente_id && (() => { const p = data.pacientes.find(x => x.id === r.paciente_id); return p ? <span style={{ fontSize: 10, color: "#888" }}>· 👤 {p.apellido}, {p.nombre}</span> : null; })()}
            {!r.completado && (() => { const link = linkPosventaWhatsApp(r, data.pacientes.find(x => x.id === r.paciente_id)); return link ? <a href={link} target="_blank" rel="noopener noreferrer" title="Escribirle por WhatsApp" onClick={e => e.stopPropagation()} style={{ fontSize: 12, textDecoration: "none", flexShrink: 0 }}>📱</a> : null; })()}
            <button type="button" onClick={e => { e.stopPropagation(); eliminarRecConSerie(r); }}
              style={{ background: "none", border: "none", color: "#D1D5DB", cursor: "pointer", fontSize: 13, padding: 0, marginLeft: 2, flexShrink: 0 }}>×</button>
          </div>
        );
        return (
        <div>
          {/* Recordatorios "antes de empezar" — siempre visibles arriba, sin scroll */}
          {recsAntesDia.length > 0 && (
            <div style={{ background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 10, padding: "8px 10px", marginBottom: 8 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#B45309", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>☀️ Antes de empezar</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {recsAntesDia.map(r => <ItemRec key={r.id} r={r} />)}
              </div>
            </div>
          )}

          <div style={{ border: "1.5px solid #E5E7EB", borderRadius: 12, background: "#fff", overflowX: "auto", overflowY: "auto", maxHeight: "calc(100vh - 280px)", WebkitOverflowScrolling: "touch" }}>
            <div style={{ display: "flex", minWidth: 320 }}>
              <div style={{ position: "sticky", left: 0, zIndex: 10, background: "#F8FAFC", flexShrink: 0, borderRight: "1.5px solid #E5E7EB" }}>
                <ColumnaHoras slotH={SLOT_H_DIA} />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <GrillaHoraria fecha={filtroFecha} entradas={entradasDia(filtroFecha).filter(e => e._kind !== "recordatorio")} slotH={SLOT_H_DIA}
                  profKey={profsVisibles.length === 1 ? profsVisibles[0] : null} />
              </div>
            </div>
          </div>

          {/* Recordatorios "al terminar" — siempre visibles abajo, sin scroll */}
          {recsDespuesDia.length > 0 && (
            <div style={{ background: "#F9FAFB", border: "1.5px solid #E5E7EB", borderRadius: 10, padding: "8px 10px", marginTop: 8 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>🌙 Al terminar</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {recsDespuesDia.map(r => <ItemRec key={r.id} r={r} />)}
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* ── Vista SEMANA ──────────────────────────────────────────────────────── */}
      {vista === "semana" && (() => {
        const PROFS_SEM = PROFESIONALES;

        function entsProfFecha(profKey, fecha) {
          const turnos = data.turnos
            .filter(t => t.fecha === fecha && (mostrarCancelados || !ESTADOS_OCULTOS.includes(t.estado) || (t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado"))
            .filter(t => {
              if ((t.motivo||"").includes("BLOQUEADO")) return t.profesional === profKey;
              return t.profesional === profKey || (!t.profesional && profKey === "Lic. Cecilia Miatello");
            });
          // No incluir recordatorios en la grilla — se muestran al pie
          return turnos.map(t => ({ ...t, _kind: ((t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado") ? "bloqueo" : "turno" }));
        }

        const totalCols = `44px repeat(6, minmax(110px, 1fr))`;

        const numProfs = profsVisibles.length;
        const minColW = 90;
        const totalGridW = 44 + diasSemana.length * numProfs * minColW;

        return (
          <div style={{ border: "1.5px solid #E5E7EB", borderRadius: 12, background: "#fff", overflow: "auto", maxHeight: "calc(100vh - 200px)", WebkitOverflowScrolling: "touch" }}>
            <div style={{ minWidth: totalGridW }}>
              {/* Header días sticky top */}
              <div style={{ display: "grid", gridTemplateColumns: totalCols, borderBottom: "2px solid #E5E7EB", position: "sticky", top: 0, zIndex: 20, background: "#fff" }}>
                <div style={{ background: "#F8FAFC", borderRight: "1.5px solid #E5E7EB", position: "sticky", left: 0, zIndex: 25 }} />
                {diasSemana.map((fecha, idxDia) => {
                  const hoy = fecha === today();
                  const bloqueosPorProf = PROFESIONALES.map(p => entsProfFecha(p.key, fecha).filter(e => e._kind === "bloqueo").length > 0);
                  const algoBloq = bloqueosPorProf.some(Boolean);
                  const esLunes = idxDia === 0;
                  const cumplesSemana = esLunes ? cumplesDeLaSemana(fecha) : [];
                  const especialesSemana = esLunes ? especialesDeLaSemana(fecha) : [];
                  return (
                    <div key={fecha} onClick={() => { setVista("dia"); setFiltroFecha(fecha); }}
                      style={{ background: hoy ? "#1a6b6b" : algoBloq ? "#FEF3F3" : "#F8FAFC", padding: "6px 4px", textAlign: "center", cursor: "pointer", borderRight: "2px solid #1a6b6b", position: "relative" }}>
                      {esLunes && cumplesSemana.length > 0 && (
                        <span onClick={e => { e.stopPropagation(); setVerCumpleDia(fecha); }}
                          title="Ver cumpleaños de la semana"
                          style={{ position: "absolute", top: 2, right: 2, fontSize: 13, cursor: "pointer", zIndex: 5, display: "flex", alignItems: "center", gap: 1 }}>
                          🎂{cumplesSemana.length > 1 && <span style={{ fontSize: 9, fontWeight: 800, background: "#fff", color: "#92400E", borderRadius: 8, padding: "0 3px" }}>{cumplesSemana.length}</span>}
                        </span>
                      )}
                      {esLunes && especialesSemana.length > 0 && (
                        <span onClick={e => { e.stopPropagation(); setVerEspecialDia(fecha); }}
                          title="Ver días especiales de la semana"
                          style={{ position: "absolute", top: 2, right: cumplesSemana.length > 0 ? 24 : 2, fontSize: 13, cursor: "pointer", zIndex: 5, display: "flex", alignItems: "center", gap: 1 }}>
                          📌{especialesSemana.length > 1 && <span style={{ fontSize: 9, fontWeight: 800, background: "#fff", color: "#1D4ED8", borderRadius: 8, padding: "0 3px" }}>{especialesSemana.length}</span>}
                        </span>
                      )}
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: hoy ? "rgba(255,255,255,0.6)" : "#888" }}>{nombreDia(fecha)}</div>
                      <div style={{ fontSize: 17, fontWeight: 800, color: hoy ? "#fff" : "#1a1a2e" }}>{numDia(fecha)}</div>
                      <div style={{ display: "flex", justifyContent: "center", gap: 4, marginTop: 2 }}>
                        {PROFESIONALES.map((p, pi) => verProf(p.key) && (
                          <span key={p.key} style={{ fontSize: 8, fontWeight: 700, color: bloqueosPorProf[pi] ? "#991B1B" : p.color, background: bloqueosPorProf[pi] ? "#FEE2E2" : p.bg, borderRadius: 4, padding: "1px 4px" }}>{bloqueosPorProf[pi] ? `🔒${p.short}` : p.short}</span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Cuerpo: cada día dividido en 2 sub-columnas */}
              {(() => {
                // Calcular altura máxima de recordatorios "antes" y "después" en toda la semana,
                // para que la franja horaria quede alineada entre todos los días.
                const recsAntesPorDia = diasSemana.map(f => data.recordatorios.filter(r => r.fecha === f && true).length);
                const recsDespuesPorDia = diasSemana.map(f => data.recordatorios.filter(r => r.fecha === f && false).length);
                const maxAntes = Math.max(...recsAntesPorDia, 0);
                const maxDespues = Math.max(...recsDespuesPorDia, 0);
                // Mostramos hasta 4 ítems de alto; si hay más, queda scrolleable dentro del bloque
                const CAP_ITEMS = 4;
                const itemsAntes = Math.min(maxAntes, CAP_ITEMS);
                const itemsDespues = Math.min(maxDespues, CAP_ITEMS);
                // Altura fija: header (12px) + N items de 18px + gap de 2px entre ellos + padding (8px)
                const altAntes = maxAntes > 0 ? 12 + itemsAntes * 18 + (itemsAntes - 1) * 2 + 8 : 0;
                const altDespues = maxDespues > 0 ? 12 + itemsDespues * 18 + (itemsDespues - 1) * 2 + 8 : 0;
                return (
              <div style={{ display: "flex" }}>
                {/* Columna horas sticky left */}
                <div style={{ position: "sticky", left: 0, zIndex: 15, flexShrink: 0, background: "#F8FAFC", display: "flex", flexDirection: "column" }}>
                  {altAntes > 0 && <div style={{ height: altAntes, borderBottom: "2px dashed #FDE68A", background: "#FFFBEB" }} />}
                  <ColumnaHoras slotH={SLOT_H_SEM} />
                  {altDespues > 0 && <div style={{ height: altDespues, borderTop: "2px dashed #E5E7EB", background: "#F9FAFB" }} />}
                </div>

                {/* 6 días */}
                <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(6, 1fr)" }}>
                  {diasSemana.map(fecha => {
                    const profsFilt = PROFS_SEM.filter(p => verProf(p.key));
                    return (
                    <div key={fecha} style={{ borderRight: "2px solid #1a6b6b", display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden" }}>
                      {/* Recordatorios "antes de empezar" — altura fija igual en todos los días */}
                      <RecordatoriosBloque fecha={fecha} momento="antes" alturaFija={altAntes} />
                      <div style={{ display: "grid", gridTemplateColumns: `repeat(${profsFilt.length}, 1fr)` }}>
                      {profsFilt.map((prof, pi) => {
                        const ents = entsProfFecha(prof.key, fecha);
                        const conCols = asignarCols(ents);
                        const totalH = TOTAL_SLOTS * SLOT_H_SEM;
                        const tieneBloqueo = ents.some(e => e._kind === "bloqueo");
                        return (
                          <div key={prof.key} style={{ position: "relative", height: totalH, overflow: "hidden", borderRight: pi < profsFilt.length - 1 ? "1px dashed #E5E7EB" : "none" }}>
                            {/* Líneas fondo con disponibilidad */}
                            {HORAS.map((h, i) => {
                              const esM = i % 2 !== 0;
                              const disp = isDisponible(fecha, h, prof.key);
                              // Color solo por disponibilidad — el bloqueo no tiñe el fondo
                              let bgBase;
                              if (disp === true) {
                                bgBase = esM ? "#D4F4D4" : "#BFEFBF"; // verde mas contrastado
                              } else if (disp === false) {
                                bgBase = esM ? "#D1D1D1" : "#C4C4C4"; // gris mas contrastado
                              } else {
                                bgBase = esM ? "#FAFAFA" : "#fff"; // sin config = blanco
                              }
                              return (
                                <div key={h} onClick={() => { abrirNueva(fecha, h); setTimeout(() => setFormEntrada(f => ({ ...f, profesional: prof.key })), 0); }}
                                  style={{ position: "absolute", top: i * SLOT_H_SEM, left: 0, right: 0, height: SLOT_H_SEM,
                                    borderBottom: `1px solid ${esM ? "#F0F0F0" : "#E8E8E8"}`, zIndex: 1, cursor: "pointer",
                                    background: bgBase }}
                                  onMouseEnter={e => e.currentTarget.style.background = disp === false ? "#DCDCDC" : "#D0F0D0"}
                                  onMouseLeave={e => e.currentTarget.style.background = bgBase}
                                />
                              );
                            })}
                            {/* Entradas */}
                            {conCols.filter(e => e._kind !== "bloqueo").map(e => (
                              <ChipEntrada key={e._kind + e.id} entrada={e} slotH={SLOT_H_SEM}
                                col={e._col || 0} totalCols={e._totalCols || 1}
                                onEdit={() => abrirEditar(e)}
                                onDelete={() => eliminarEntrada(e)}
                              />
                            ))}
                            {/* Líneas verde inicio/fin disponibilidad (una por franja) */}
                            {(() => {
                              const conf = getDispEfectiva(fecha, prof.key);
                              if (!conf) return null;
                              const franjas = franjasDeConf(conf);
                              return franjas.map((fr, fi) => {
                                const topI = fr.horaDesde ? (horaAMin(fr.horaDesde) - HORA_INICIO * 60) / 30 * SLOT_H_SEM : null;
                                const topF = fr.horaHasta ? (horaAMin(fr.horaHasta) - HORA_INICIO * 60) / 30 * SLOT_H_SEM : null;
                                return (<React.Fragment key={fi}>
                                  {topI !== null && topI > 0 && (
                                    <div style={{ position: "absolute", top: topI, left: 0, right: 0, height: 2, background: "#1a6b6b", zIndex: 8, opacity: 0.7 }}>
                                      <span style={{ position: "absolute", left: 1, top: -9, fontSize: 7, fontWeight: 700, color: "#1a6b6b", background: "#fff", padding: "0 2px", borderRadius: 2 }}>{fr.horaDesde?.slice(0,5)}</span>
                                    </div>
                                  )}
                                  {topF !== null && (
                                    <div style={{ position: "absolute", top: topF, left: 0, right: 0, height: 2, background: "#1a6b6b", zIndex: 8, opacity: 0.7 }}>
                                      <span style={{ position: "absolute", right: 1, top: -9, fontSize: 7, fontWeight: 700, color: "#1a6b6b", background: "#fff", padding: "0 2px", borderRadius: 2 }}>{fr.horaHasta?.slice(0,5)}</span>
                                    </div>
                                  )}
                                </React.Fragment>);
                              });
                            })()}
                            {/* Bloqueos como overlay con botón eliminar (uno por cada bloqueo del día) */}
                            {tieneBloqueo && ents.filter(e => e._kind === "bloqueo").map(blq => {
                              const { top, height } = entradaLayout(blq, SLOT_H_SEM);
                              const motivoBlq = (blq.motivo || "").replace("🔒 BLOQUEADO: ", "").trim();
                              return (
                                <div key={"blq-"+blq.id} title={motivoBlq || undefined}
                                  onClick={e => { e.stopPropagation(); abrirEditar(blq); }}
                                  style={{ position: "absolute", top, left: 1, right: 1, height, zIndex: 2,
                                  background: "repeating-linear-gradient(45deg,#FEE2E2,#FEE2E2 5px,rgba(255,255,255,0.6) 5px,rgba(255,255,255,0.6) 10px)",
                                  border: "1px solid #FECACA", borderRadius: 5, padding: "2px 4px", cursor: "pointer",
                                  display: "flex", flexDirection: "column", justifyContent: "flex-start", overflow: "hidden" }}>
                                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
                                    <span style={{ fontSize: 8, fontWeight: 800, color: "#991B1B" }}>🔒 {prof.short}</span>
                                    <div style={{ display: "flex", gap: 2, flexShrink: 0 }}>
                                      {blq.notas && blq.notas.startsWith("serie:") && (
                                        <button type="button"
                                          onClick={async e => {
                                            e.stopPropagation();
                                            const serieId = blq.notas;
                                            if (window.confirm("¿Eliminar TODOS los bloqueos de esta serie?")) {
                                              const serie = data.turnos.filter(t => t.notas === serieId && t.estado === "bloqueado");
                                              await Promise.all(serie.map(t => db.eliminarTurno(t.id)));
                                            }
                                          }}
                                          style={{ background: "rgba(255,255,255,0.85)", border: "none", borderRadius: 3, padding: "1px 4px", fontSize: 8, cursor: "pointer", color: "#991B1B", lineHeight: 1, whiteSpace: "nowrap" }}>
                                          Serie
                                        </button>
                                      )}
                                      <button type="button"
                                        onClick={e => { e.stopPropagation(); abrirEditar(blq); }}
                                        style={{ background: "rgba(255,255,255,0.85)", border: "none", borderRadius: 3, width: 14, height: 14, fontSize: 8, cursor: "pointer", color: "#991B1B", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, lineHeight: 1, flexShrink: 0 }}>✎</button>
                                      <button type="button"
                                        onClick={e => { e.stopPropagation(); if (window.confirm("¿Eliminar este bloqueo?")) { marcarFeriadoExcluido(blq); db.eliminarTurno(blq.id); } }}
                                        style={{ background: "rgba(255,255,255,0.85)", border: "none", borderRadius: 3, width: 14, height: 14, fontSize: 9, cursor: "pointer", color: "#DC2626", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, lineHeight: 1, flexShrink: 0 }}>×</button>
                                    </div>
                                  </div>
                                  {motivoBlq && height > 24 && (
                                    <span style={{ fontSize: 8, color: "#991B1B", opacity: 0.9, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{motivoBlq}</span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                      </div>
                      {/* Recordatorios "al terminar" — altura fija igual en todos los días */}
                      <RecordatoriosBloque fecha={fecha} momento="despues" alturaFija={altDespues} />
                    </div>
                    );
                  })}
                </div>
                </div>
                );
              })()}
              </div>
            </div>
        );
      })()}

      {/* ── Vista TODOS ───────────────────────────────────────────────────────── */}
      {vista === "todos" && (() => {
        const SLOT_H_AG = 48;
        const totalHeight = TOTAL_SLOTS * SLOT_H_AG;

        const PROFS = PROFESIONALES;

        function entradasProf(profKey) {
          const turnos = data.turnos
            .filter(t => t.fecha === filtroFecha && (mostrarCancelados || !ESTADOS_OCULTOS.includes(t.estado) || (t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado"))
            .filter(t => {
              if ((t.motivo||"").includes("BLOQUEADO")) return t.profesional === profKey;
              return t.profesional === profKey || (!t.profesional && profKey === "Lic. Cecilia Miatello");
            });
          const recs = data.recordatorios
            .filter(r => r.fecha === filtroFecha)
            .filter(r => !r.profesional || r.profesional === profKey);
          return [
            ...turnos.map(t => ({ ...t, _kind: ((t.motivo||"").includes("BLOQUEADO") || t.estado === "bloqueado") ? "bloqueo" : "turno" })),
            ...recs.map(r => ({ ...r, _kind: "recordatorio", hora: r.hora || "08:00" })),
          ];
        }

        return (
          <div>
            {/* Selector de fecha para agenda */}
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
              <button type="button" onClick={() => setFiltroFecha(addDays(filtroFecha, -1))} style={{ ...btnSecondary, padding: "6px 10px" }}>‹</button>
              <input type="date" value={filtroFecha} onChange={e => setFiltroFecha(e.target.value)} style={{ ...inputStyle, width: "auto" }} />
              <button type="button" onClick={() => setFiltroFecha(addDays(filtroFecha, 1))} style={{ ...btnSecondary, padding: "6px 10px" }}>›</button>
              <button type="button" onClick={() => setFiltroFecha(today())} style={{ ...btnSecondary, padding: "6px 10px", fontSize: 12 }}>Hoy</button>
              <span style={{ fontSize: 13, color: "#888", marginLeft: 4 }}>
                {["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"][new Date(filtroFecha + "T12:00:00").getDay()]} {numDia(filtroFecha)} {mesCorto(filtroFecha)}
              </span>
            </div>

            <div style={{ border: "1.5px solid #E5E7EB", borderRadius: 12, background: "#fff", overflowX: "auto", overflowY: "auto", maxHeight: "calc(100vh - 200px)", WebkitOverflowScrolling: "touch" }}>
              {/* Header profesionales sticky */}
              <div style={{ display: "grid", gridTemplateColumns: `44px repeat(${profsVisibles.length}, 1fr)`, borderBottom: "2px solid #E5E7EB", position: "sticky", top: 0, zIndex: 20, background: "#fff", minWidth: 320 }}>
                <div style={{ background: "#F8FAFC", borderRight: "1.5px solid #E5E7EB" }} />
                {PROFS.filter(p => verProf(p.key)).map(prof => {
                  const ents = entradasProf(prof.key);
                  const bloqueos = ents.filter(e => e._kind === "bloqueo");
                  const normales = ents.filter(e => e._kind !== "bloqueo");
                  return (
                    <div key={prof.key} style={{ background: bloqueos.length > 0 ? "#FEE2E2" : prof.bg, padding: "10px 14px", borderRight: "1px solid #E5E7EB", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 15, color: bloqueos.length > 0 ? "#991B1B" : prof.color }}>{prof.label}</div>
                        <div style={{ fontSize: 11, color: bloqueos.length > 0 ? "#DC2626" : prof.color, opacity: 0.8 }}>
                          {bloqueos.length > 0 && "🔒 "}
                          {normales.length} entrada{normales.length !== 1 ? "s" : ""}
                          {bloqueos.length > 0 && " · bloqueado"}
                        </div>
                      </div>
                      <button type="button" onClick={() => abrirNueva(filtroFecha, "09:00")}
                        style={{ background: prof.color, color: "#fff", border: "none", borderRadius: 8, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ Turno</button>
                    </div>
                  );
                })}
              </div>

              {/* Cuerpo dual */}
              <div style={{ display: "grid", gridTemplateColumns: `44px repeat(${profsVisibles.length}, 1fr)`, minWidth: 320 }}>
                {/* Columna horas */}
                <ColumnaHoras slotH={SLOT_H_AG} />

                {/* Columna por profesional */}
                {PROFS.filter(p => verProf(p.key)).map(prof => {
                  const ents = entradasProf(prof.key);
                  const conCols = asignarCols(ents);

                  return (
                    <div key={prof.key} style={{ borderRight: "1px solid #EFEFEF", position: "relative", height: totalHeight }}>
                      {/* Líneas de fondo */}
                      {HORAS.map((h, i) => {
                        const esM = i % 2 !== 0;
                        return (
                          <div key={h}
                            onClick={() => { abrirNueva(filtroFecha, h); setFormEntrada(f => ({ ...f, profesional: prof.key })); }}
                            style={{ position: "absolute", top: i * SLOT_H_AG, left: 0, right: 0, height: SLOT_H_AG,
                              borderBottom: `1px solid ${esM ? "#F5F5F5" : "#E5E7EB"}`,
                              background: esM ? "#FAFAFA" : "#fff", zIndex: 1, cursor: "pointer" }}
                            onMouseEnter={e => e.currentTarget.style.background = prof.bg + "88"}
                            onMouseLeave={e => e.currentTarget.style.background = esM ? "#FAFAFA" : "#fff"}
                          />
                        );
                      })}

                      {/* Bloqueos como fondo semitransparente */}
                      {ents.filter(e => e._kind === "bloqueo").map(e => {
                        const ini = horaAMin(e.hora);
                        const fin = e.hora_fin ? horaAMin(e.hora_fin) : ini + (HORA_FIN - HORA_INICIO) * 60;
                        const top = (ini - HORA_INICIO * 60) / 30 * SLOT_H_AG;
                        const height = Math.max((fin - ini) / 30 * SLOT_H_AG, SLOT_H_AG);
                        const motivoBlq = (e.motivo || "").replace("🔒 BLOQUEADO: ", "");
                        return (
                          <div key={"blq-"+e.id} title={motivoBlq || undefined}
                            onClick={ev => { ev.stopPropagation(); abrirEditar(e); }}
                            style={{
                            position: "absolute", top, left: 0, right: 0, height,
                            background: "repeating-linear-gradient(45deg,#FEE2E2,#FEE2E2 5px,rgba(255,255,255,0.7) 5px,rgba(255,255,255,0.7) 10px)",
                            borderTop: "2px solid #FECACA", borderBottom: "2px solid #FECACA",
                            zIndex: 2, display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: "4px 8px", cursor: "pointer"
                          }}>
                            <span style={{ fontSize: 10, fontWeight: 800, color: "#991B1B", background: "rgba(255,255,255,0.85)", borderRadius: 4, padding: "2px 6px" }}>
                              🔒 {e.hora?.slice(0,5)}{e.hora_fin ? `–${e.hora_fin.slice(0,5)}` : ""} · {motivoBlq || "Bloqueo"}
                            </span>
                            <button type="button"
                              onClick={ev => { ev.stopPropagation(); abrirEditar(e); }}
                              style={{ background: "rgba(255,255,255,0.9)", border: "none", borderRadius: 4, padding: "2px 6px", fontSize: 11, cursor: "pointer", color: "#991B1B", fontWeight: 700, flexShrink: 0 }}>✎ Editar</button>
                          </div>
                        );
                      })}

                      {/* Turnos normales sobre el fondo */}
                      {conCols.filter(e => e._kind !== "bloqueo").map(e => (
                        <ChipEntrada key={e._kind + e.id} entrada={e} slotH={SLOT_H_AG}
                          col={e._col || 0} totalCols={e._totalCols || 1}
                          onEdit={() => abrirEditar(e)}
                          onDelete={() => eliminarEntrada(e)}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Modal bloqueo ─────────────────────────────────────────────────────── */}
      {modalBloqueo && <ModalBloqueo onClose={() => setModalBloqueo(false)} db={db} fechaInicial={vista === "dia" ? filtroFecha : today()} />}

      {/* ── Modal cumpleaños de la semana ─────────────────────────────────────── */}
      {verCumpleDia && (() => {
        const cumples = cumplesDeLaSemana(verCumpleDia);
        const finSemana = addDays(verCumpleDia, 6);
        return (
          <Modal title={`🎂 Cumpleaños de la semana — ${formatFecha(verCumpleDia)} al ${formatFecha(finSemana)}`} onClose={() => setVerCumpleDia(null)}>
            {cumples.length === 0
              ? <div style={{ textAlign: "center", color: "#aaa", padding: 20 }}>Sin cumpleaños esta semana</div>
              : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {cumples.map(c => (
                  <div key={c.id + c.fecha} onClick={() => {
                      if (c._kind === "paciente") {
                        setFichaPacienteId(c.id);
                        setVerCumpleDia(null);
                      }
                    }}
                    style={{
                      background: c._kind === "paciente" ? "#FFF7ED" : "#EEF2FF",
                      border: `1.5px solid ${c._kind === "paciente" ? "#FED7AA" : "#C7D2FE"}`,
                      borderRadius: 10, padding: "12px 16px",
                      display: "flex", justifyContent: "space-between", alignItems: "center",
                      cursor: c._kind === "paciente" ? "pointer" : "default"
                    }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>🎉 {c.nombre}</div>
                      <div style={{ fontSize: 12, color: "#888" }}>{c.tipo} · {nombreDia(c.fecha)} {numDia(c.fecha)}</div>
                    </div>
                    {c._kind === "paciente" && (() => {
                      const pac = data.pacientes.find(p => p.id === c.id);
                      const link = pac ? linkSaludoCumpleWhatsApp(pac) : null;
                      return (
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          {link && (
                            <a href={link} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                              style={{ background: "#25D366", color: "#fff", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap" }}>
                              📱 Saludar
                            </a>
                          )}
                          <span style={{ fontSize: 12, color: "#92400E", fontWeight: 600 }}>Ver ficha →</span>
                        </div>
                      );
                    })()}
                  </div>
                ))}
              </div>
            }
          </Modal>
        );
      })()}

      {/* ── Modal días especiales de la semana ──────────────────────────────────── */}
      {verEspecialDia && (() => {
        const especiales = especialesDeLaSemana(verEspecialDia);
        const finSemana = addDays(verEspecialDia, 6);
        return (
          <Modal title={`📌 Días especiales de la semana — ${formatFecha(verEspecialDia)} al ${formatFecha(finSemana)}`} onClose={() => setVerEspecialDia(null)}>
            {especiales.length === 0
              ? <div style={{ textAlign: "center", color: "#aaa", padding: 20 }}>Sin días especiales esta semana</div>
              : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {especiales.map(e => (
                  <div key={e.id + e.fecha}
                    style={{
                      background: "#EFF6FF", border: "1.5px solid #BFDBFE",
                      borderRadius: 10, padding: "12px 16px",
                    }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>📌 {e.nombre}</div>
                    <div style={{ fontSize: 12, color: "#888" }}>{nombreDia(e.fecha)} {numDia(e.fecha)}</div>
                    {e.descripcion && <div style={{ fontSize: 12, color: "#1E40AF", marginTop: 4 }}>{e.descripcion}</div>}
                  </div>
                ))}
              </div>
            }
          </Modal>
        );
      })()}

      {fichaPacienteId && (
        <FichaPaciente
          pacienteId={fichaPacienteId}
          data={data}
          db={db}
          usuario={usuario}
          onClose={() => setFichaPacienteId(null)}
          onAbrirVenta={onAbrirVenta}
        />
      )}

      {/* ── HC rápida ─────────────────────────────────────────────────────────── */}
      {verHCTurno && (() => {
        const pac = pacientes.find(p => p.id === verHCTurno);
        if (!pac) return null;
        const historia = [...(pac.historia||[])].reverse();
        const comprasPac = data.compras.filter(c => c.paciente_id === verHCTurno).map(c => ({
          id: c.id, fecha: c.fecha, _tipo: "compra",
          descripcion: `Insumos: ${(c.insumos||[]).map(i=>i.nombre).join(", ")} · $${(parseFloat(c.total)||0).toLocaleString("es-AR")}`,
          tipo: c.estado === "pagado" ? "✅ Insumo pagado" : "🛍️ Insumo pendiente"
        }));
        const ventasPac = data.ventas.filter(v => v.paciente_id === verHCTurno).map(v => ({
          id: v.id, fecha: v.fecha, _tipo: "venta",
          descripcion: `${[v.marca_der,v.modelo_der].filter(Boolean).join(" ")||v.dispositivo||""} · $${(parseFloat(v.precio)||0).toLocaleString("es-AR")}`,
          tipo: `🛒 ${COLORES_VENTA[v.estado]?.label||v.estado}${sufijoStockVenta(v, data.stock)}`
        }));
        const todo = [...historia.map(e=>({...e,_tipo:"hc"})), ...comprasPac, ...ventasPac]
          .filter(e=>e.fecha).sort((a,b)=>b.fecha.localeCompare(a.fecha));
        const colores = { hc:{bg:"#F0FDF4",border:"#BBF7D0"}, compra:{bg:"#FEF3C7",border:"#FDE68A"}, venta:{bg:"#E0F2FE",border:"#BAE6FD"} };

        return (
          <Modal title={`HC · ${pac.apellido}, ${pac.nombre}`} onClose={() => setVerHCTurno(null)}>
            {/* Datos del paciente editables */}
            <div style={{ background: "#F8FAFC", borderRadius: 10, padding: "12px 14px", marginBottom: 14, fontSize: 13 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>Datos del paciente</span>
                <button type="button" onClick={() => {
                  cerrarModal();
                  setVerHCTurno(null);
                  if (onEditarPaciente) onEditarPaciente(pac.id);
                }} style={{ background: "#EEF2FF", color: "#4338CA", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                  ✏️ Editar ficha completa
                </button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <div style={{ display:"flex", alignItems:"center", gap:4 }}>📞 {pac.telefono||"—"}{pac.telefono && <CopyButton text={pac.telefono} label="tel"/>}</div>
                <div>🏥 {pac.obraSocial||pac.obra_social||"Particular"}</div>
                {pac.diagnostico && <div style={{ gridColumn:"span 2" }}>🩺 {pac.diagnostico}</div>}
                {pac.audifono && <div style={{ gridColumn:"span 2" }}>👂 {pac.audifono}</div>}
                {(pac.derivadoPor||pac.derivado_por) && <div style={{ gridColumn:"span 2" }}>Derivado: {pac.derivadoPor||pac.derivado_por}</div>}
              </div>
            </div>

            {/* Historial */}
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Historial completo</div>
            {todo.length === 0
              ? <div style={{ textAlign:"center", color:"#aaa", padding: 20 }}>Sin entradas</div>
              : <div style={{ display:"flex", flexDirection:"column", gap: 8, maxHeight: 380, overflowY:"auto" }}>
                {todo.map(ev => {
                  const c = colores[ev._tipo] || colores.hc;
                  return (
                    <div key={ev._tipo+ev.id} style={{ background: c.bg, border:`1px solid ${c.border}`, borderRadius: 8, padding: "8px 12px" }}>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom: 3 }}>
                        <span style={{ fontSize: 12, fontWeight: 700 }}>{ev.tipo}</span>
                        <span style={{ fontSize: 11, color: "#888" }}>{formatFecha(ev.fecha)}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: 13 }}>{ev.descripcion}</p>
                      {ev._tipo === "hc" && <AdjuntosHC adjuntos={ev.adjuntos} />}
                      {ev.profesional && <div style={{ fontSize: 11, color:"#888", marginTop:3 }}>{ev.profesional}</div>}
                    </div>
                  );
                })}
              </div>
            }
            <div style={{ display:"flex", justifyContent:"flex-end", marginTop: 14 }}>
              <button onClick={() => setVerHCTurno(null)} style={btnSecondary}>Cerrar</button>
            </div>
          </Modal>
        );
      })()}

      {/* ── Modal nueva/editar entrada ────────────────────────────────────────── */}
      {modalEntrada && (
        <Modal title={modalEntrada.editando ? "Editar entrada" : "Nueva entrada"} onClose={cerrarModal}>
          {/* Selector tipo */}
          {!modalEntrada.editando && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#555", marginBottom: 8 }}>Tipo de entrada</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {Object.entries(TIPOS_ENTRADA).map(([k, v]) => (
                  <button key={k} type="button" onClick={() => setTipoEntrada(k)} style={{
                    background: tipoEntrada === k ? v.bg : "#F3F4F6",
                    color: tipoEntrada === k ? v.color : "#6B7280",
                    border: tipoEntrada === k ? `2px solid ${v.color}` : "2px solid #E5E7EB",
                    borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer"
                  }}>{v.emoji} {v.label}</button>
                ))}
              </div>
            </div>
          )}

          {/* Fecha y hora */}
          <div style={{ display: "grid", gridTemplateColumns: tipoEntrada === "recordatorio" ? "1fr" : "1fr 1fr 1fr", gap: 12 }}>
            <Field label="Fecha *"><input type="date" style={inputStyle} value={formEntrada.fecha || ""} onChange={e => setFormEntrada(f => ({ ...f, fecha: e.target.value }))} /></Field>
            {tipoEntrada !== "recordatorio" && <Field label="Hora inicio *"><input type="time" style={inputStyle} value={formEntrada.hora || ""} onChange={e => setFormEntrada(f => ({ ...f, hora: e.target.value, hora_fin: calcularHoraFin(e.target.value, f.practicas?.[0] || "") }))} /></Field>}
            {tipoEntrada !== "recordatorio" && <Field label="Hora fin"><input type="time" style={inputStyle} value={formEntrada.hora_fin || ""} onChange={e => setFormEntrada(f => ({ ...f, hora_fin: e.target.value }))} /></Field>}
          </div>

          {/* Según tipo */}
          {tipoEntrada === "turno" && (
            <>
              {/* Selector de paciente con búsqueda y creación */}
              <div style={{ background: "#F8FAFC", border: "1.5px solid #E5E7EB", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>👤 Paciente</span>
                  {!mostrarNuevoPacEntrada && (
                    <button type="button" onClick={() => { setMostrarNuevoPacEntrada(true); setFormEntrada(f => ({ ...f, paciente_id: "" })); }}
                      style={{ background: "#EEF2FF", color: "#4338CA", border: "none", borderRadius: 6, padding: "4px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ Crear nuevo</button>
                  )}
                </div>
                {!mostrarNuevoPacEntrada ? (
                  formEntrada.paciente_id ? (
                    <div>
                      {(() => { const p = pacientes.find(x => x.id === formEntrada.paciente_id); return p ? (
                        <div style={{ background: "#EEF2FF", borderRadius: 8, padding: "10px 14px", position: "relative" }}>
                          <button type="button" onClick={() => { setFormEntrada(f => ({ ...f, paciente_id: "" })); setBusquedaEntrada(""); }}
                            style={{ position: "absolute", top: 8, right: 10, background: "none", border: "none", color: "#6366F1", fontSize: 18, cursor: "pointer", lineHeight: 1 }}>×</button>
                          <div style={{ fontWeight: 700, fontSize: 15, color: "#3730A3", marginBottom: 6 }}>{p.apellido}, {p.nombre}</div>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, fontSize: 12 }}>
                            <div style={{ color: "#4338CA" }}>📞 {p.telefono || "Sin teléfono"}{p.telefono && <CopyButton text={p.telefono} label="tel" />}</div>
                            <div style={{ color: "#4338CA" }}>🏥 {p.obraSocial || p.obra_social || "Particular"}</div>
                            {(p.fechaNac || p.fecha_nac) && calcEdad(p.fechaNac || p.fecha_nac) !== null && (
                              <div style={{ color: "#6366F1" }}>🎂 {calcEdad(p.fechaNac || p.fecha_nac)} años</div>
                            )}
                            {(p.derivadoPor || p.derivado_por) && (
                              <div style={{ color: "#6366F1" }}>👨‍⚕️ {p.derivadoPor || p.derivado_por}</div>
                            )}
                            {p.diagnostico && (
                              <div style={{ color: "#4338CA", gridColumn: "span 2" }}>🩺 {p.diagnostico}</div>
                            )}
                            {(p.audifono_der || p.audifono) && (
                              <div style={{ color: "#4338CA", gridColumn: "span 2" }}>👂 {p.audifono_der || p.audifono}{detalleAudifono(p, "der")}</div>
                            )}
                          </div>
                          {modalEntrada.editando && formEntrada.fecha && (
                            (() => { const link = linkRecordatorioWhatsApp(modalEntrada.editando, p); return link ? (
                              <a href={link} target="_blank" rel="noopener noreferrer"
                                style={{ display: "inline-block", marginTop: 10, background: "#25D366", color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", textDecoration: "none" }}>
                                📱 Recordar turno por WhatsApp
                              </a>
                            ) : (
                              <div style={{ marginTop: 10, fontSize: 11, color: "#B91C1C" }}>Sin teléfono cargado para enviar WhatsApp</div>
                            ); })()
                          )}
                        </div>
                      ) : null; })()}
                    </div>
                  ) : (
                    <>
                      <input style={{ ...inputStyle, marginBottom: 8 }} placeholder="Buscar por nombre o DNI..."
                        value={busquedaEntrada} onChange={e => setBusquedaEntrada(e.target.value)} />
                      {busquedaEntrada.length > 1 && (
                        <div style={{ border: "1px solid #E5E7EB", borderRadius: 8, maxHeight: 160, overflowY: "auto", background: "#fff" }}>
                          {pacientes.filter(p => normalizar(`${p.nombre} ${p.apellido} ${p.dni||""}`).includes(normalizar(busquedaEntrada))).length === 0
                            ? <div style={{ padding: "10px 14px", fontSize: 13, color: "#aaa" }}>No encontrado.
                                <button type="button" onClick={() => setMostrarNuevoPacEntrada(true)}
                                  style={{ background: "none", border: "none", color: "#4338CA", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>¿Crear nuevo?</button>
                              </div>
                            : pacientes.filter(p => normalizar(`${p.nombre} ${p.apellido} ${p.dni||""}`).includes(normalizar(busquedaEntrada))).map(p => (
                              <div key={p.id} onClick={() => { setFormEntrada(f => ({ ...f, paciente_id: p.id })); setBusquedaEntrada(""); }}
                                style={{ padding: "10px 14px", cursor: "pointer", borderBottom: "1px solid #F3F4F6", fontSize: 14 }}
                                onMouseEnter={e => e.currentTarget.style.background = "#F0F4FF"}
                                onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                                <span style={{ fontWeight: 600 }}>{p.apellido}, {p.nombre}</span>
                                <span style={{ color: "#888", fontSize: 12, marginLeft: 8 }}>DNI: {p.dni||"—"}</span>
                              </div>
                            ))
                          }
                        </div>
                      )}
                      {busquedaEntrada.length === 0 && (
                        <div style={{ fontSize: 12, color: "#aaa" }}>
                          Escribí para buscar · o dejá vacío para visita/reunión sin paciente
                        </div>
                      )}
                    </>
                  )
                ) : (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "#059669" }}>✦ Nuevo paciente</span>
                      <button type="button" onClick={() => { setMostrarNuevoPacEntrada(false); setFormNuevoPac(FORM_PAC_VACIO); }}
                        style={{ background: "none", border: "none", color: "#888", fontSize: 13, cursor: "pointer" }}>← Volver</button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <Field label="Nombre *"><input style={inputStyle} value={formNuevoPac.nombre} onChange={e => setFormNuevoPac(f => ({ ...f, nombre: e.target.value }))} /></Field>
                      <Field label="Apellido *"><input style={inputStyle} value={formNuevoPac.apellido} onChange={e => setFormNuevoPac(f => ({ ...f, apellido: e.target.value }))} /></Field>
                      <Field label="DNI"><input style={inputStyle} value={formNuevoPac.dni} onChange={e => setFormNuevoPac(f => ({ ...f, dni: e.target.value }))} /></Field>
                      <Field label="Teléfono"><input style={inputStyle} value={formNuevoPac.telefono} onChange={e => setFormNuevoPac(f => ({ ...f, telefono: e.target.value }))} /></Field>
                      <Field label="Obra social"><SelectObraSocial pacientes={data.pacientes} value={formNuevoPac.obraSocial} onChange={v => setFormNuevoPac(f => ({ ...f, obraSocial: v }))} /></Field>
                      <Field label="Fecha de nac."><input type="date" style={inputStyle} value={formNuevoPac.fechaNac} onChange={e => setFormNuevoPac(f => ({ ...f, fechaNac: e.target.value }))} /></Field>
                    </div>
                    <Field label="Derivado por">
                      <DerivadoPorSelector value={formNuevoPac.derivadoPor || ""} onChange={v => setFormNuevoPac(f => ({ ...f, derivadoPor: v }))} />
                    </Field>
                    <button type="button" disabled={savingPac} onClick={async () => {
                      if (!formNuevoPac.nombre || !formNuevoPac.apellido) return alert("Nombre y apellido son obligatorios.");
                      setSavingPac(true);
                      try {
                        const np = await db.agregarPaciente({ ...formNuevoPac, historia: [], creado_por: usuario?.nombre || "" });
                        if (np) { setFormEntrada(f => ({ ...f, paciente_id: np.id })); }
                        setMostrarNuevoPacEntrada(false);
                        setFormNuevoPac(FORM_PAC_VACIO);
                      } finally { setSavingPac(false); }
                    }} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)", width: "100%", marginTop: 8 }}>
                      {savingPac ? "Creando..." : "✓ Crear y asignar al turno"}
                    </button>
                  </div>
                )}
              </div>
              <Field label="Prácticas">
                <SelectorPracticas
                  seleccionadas={Array.isArray(formEntrada.practicas) ? formEntrada.practicas : []}
                  onChange={practicas => setFormEntrada(f => ({ ...f, practicas: [...practicas] }))}
                />
              </Field>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Profesional">
                  <select style={selectStyle} value={formEntrada.profesional || ""} onChange={e => setFormEntrada(f => ({ ...f, profesional: e.target.value }))}>
                    <option value="">— Sin asignar —</option>
                    {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                  </select>
                </Field>
                <Field label="Estado">
                  <select style={selectStyle} value={formEntrada.estado || "pendiente"} onChange={e => setFormEntrada(f => ({ ...f, estado: e.target.value }))}>
                    {Object.entries(COLORES_ESTADO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </Field>
              </div>
            </>
          )}

          {tipoEntrada === "recordatorio" && (
            <>
              <Field label="Título *"><input style={inputStyle} value={formEntrada.titulo || ""} onChange={e => setFormEntrada(f => ({ ...f, titulo: e.target.value }))} placeholder="Ej: Llamar a paciente, Control audífono..." /></Field>
              <Field label="Paciente (opcional)">
                <SelectorPaciente pacientes={pacientes} placeholder="— General —" value={formEntrada.paciente_id || ""} onChange={id => setFormEntrada(f => ({ ...f, paciente_id: id }))} />
              </Field>
              {!modalEntrada?.editando ? (
                <div style={{ display: "grid", gridTemplateColumns: formEntrada.repetir ? "1fr 1fr" : "1fr", gap: 12 }}>
                  <Field label="🔁 Repetir">
                    <select style={selectStyle} value={formEntrada.repetir || ""}
                      onChange={e => {
                        const v = e.target.value;
                        setFormEntrada(f => ({
                          ...f, repetir: v,
                          repetir_hasta: v ? (f.repetir_hasta || sumarMesesClamp(f.fecha || today(), v === "anual" ? 36 : 3)) : "",
                        }));
                      }}>
                      {FRECUENCIAS_REC.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </select>
                  </Field>
                  {formEntrada.repetir && (
                    <Field label="Hasta">
                      <input type="date" style={inputStyle} min={formEntrada.fecha || ""} value={formEntrada.repetir_hasta || ""}
                        onChange={e => setFormEntrada(f => ({ ...f, repetir_hasta: e.target.value }))} />
                    </Field>
                  )}
                  {formEntrada.repetir && formEntrada.fecha && (() => {
                    const n = fechasRepeticion(formEntrada.fecha, formEntrada.repetir, formEntrada.repetir_hasta || "").length;
                    return (
                      <div style={{ gridColumn: "1 / -1", fontSize: 12, color: "#1a6b6b", background: "#e0f4f4", borderRadius: 8, padding: "6px 10px", marginTop: -4 }}>
                        Se van a crear <b>{n}</b> recordatorio{n === 1 ? "" : "s"}{n >= MAX_REPETICIONES_REC ? ` (máximo ${MAX_REPETICIONES_REC})` : ""}.
                      </div>
                    );
                  })()}
                </div>
              ) : modalEntrada.editando.serie_id ? (
                <div style={{ fontSize: 12, color: "#6B7280", background: "#F3F4F6", borderRadius: 8, padding: "6px 10px" }}>
                  🔁 Este recordatorio forma parte de una serie repetida. Al guardar o eliminar te pregunto si aplicarlo también a los siguientes.
                </div>
              ) : null}
            </>
          )}

          {tipoEntrada === "visita" && (
            <>
              <Field label="Título / Nombre *"><input style={inputStyle} value={formEntrada.titulo || formEntrada.motivo || ""} onChange={e => setFormEntrada(f => ({ ...f, titulo: e.target.value, motivo: e.target.value }))} placeholder="Ej: Reunión con Dr. Pérez..." /></Field>
              <Field label="Profesionales (podés elegir más de una)">
                {(() => {
                  const sel = Array.isArray(formEntrada.profsVisita) ? formEntrada.profsVisita
                    : formEntrada.profesional === "ambas" ? PROFESIONALES.map(p => p.key)
                    : formEntrada.profesional ? [formEntrada.profesional] : [];
                  const toggle = key => {
                    const nuevos = sel.includes(key) ? sel.filter(k => k !== key) : [...sel, key];
                    setFormEntrada(f => ({ ...f, profsVisita: nuevos, profesional: nuevos[0] || "" }));
                  };
                  return (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {PROFESIONALES.map(p => {
                        const activo = sel.includes(p.key);
                        return (
                          <button key={p.key} type="button" onClick={() => toggle(p.key)}
                            style={{ padding: "7px 12px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer",
                              border: `1.5px solid ${activo ? p.color : "#E5E7EB"}`, background: activo ? p.color + "1A" : "#fff", color: activo ? p.color : "#666" }}>
                            {activo ? "✓ " : ""}{p.key}
                          </button>
                        );
                      })}
                      {sel.length === 0 && <span style={{ fontSize: 12, color: "#999", alignSelf: "center" }}>Sin asignar</span>}
                    </div>
                  );
                })()}
              </Field>
            </>
          )}

          {tipoEntrada === "bloqueo" && (
            <>
              <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 10, padding: "10px 14px", marginBottom: 8, fontSize: 13, color: "#991B1B", fontWeight: 600 }}>
                🔒 Este horario quedará bloqueado — no se podrán asignar turnos
              </div>
              {modalEntrada?.editando?.notas?.startsWith("serie:") && (
                <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 8, padding: "8px 12px", marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "#991B1B", marginBottom: 6 }}>Este bloqueo es parte de una serie repetida</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={async () => {
                      if (window.confirm("¿Eliminar TODOS los bloqueos de esta serie?")) {
                        const serieId = modalEntrada.editando.notas;
                        const serie = data.turnos.filter(t => t.notas === serieId && t.estado === "bloqueado");
                        await Promise.all(serie.map(t => db.eliminarTurno(t.id)));
                        cerrarModal();
                      }
                    }} style={{ background: "#DC2626", color: "#fff", border: "none", borderRadius: 6, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                      🗑️ Eliminar toda la serie ({data.turnos.filter(t => t.notas === modalEntrada.editando.notas && t.estado === "bloqueado").length} bloqueos)
                    </button>
                    <button type="button" onClick={async () => {
                      if (window.confirm("¿Eliminar solo este bloqueo?")) {
                        await db.eliminarTurno(modalEntrada.editando.id);
                        cerrarModal();
                      }
                    }} style={{ ...btnSecondary, fontSize: 12, padding: "5px 12px" }}>
                      Eliminar solo este día
                    </button>
                  </div>
                </div>
              )}
              <Field label="Motivo (opcional)">
                <input style={inputStyle} value={formEntrada.titulo || ""} onChange={e => setFormEntrada(f => ({ ...f, titulo: e.target.value }))} placeholder="Ej: Capacitación, Feriado, Personal..." />
              </Field>
              <Field label="Profesional a bloquear *">
                <select style={selectStyle} value={formEntrada.profesional || ""} onChange={e => setFormEntrada(f => ({ ...f, profesional: e.target.value }))}>
                  <option value="">— Seleccionar —</option>
                  {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                  <option value="ambas">Todas las profesionales</option>
                </select>
              </Field>
            </>
          )}

          <Field label="Notas"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={formEntrada.notas || ""} onChange={e => setFormEntrada(f => ({ ...f, notas: e.target.value }))} /></Field>

          {/* Sección realizado */}
          {modalEntrada.editando && formEntrada.paciente_id && tipoEntrada === "turno" && formEntrada.estado === "realizado" && (
            <div style={{ background: "#F0FDF4", border: "1.5px solid #BBF7D0", borderRadius: 10, padding: "12px 14px", marginBottom: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#065F46", marginBottom: 10 }}>✅ Registrar en Historia Clínica</div>
              <Field label="Prácticas realizadas">
                <SelectorPracticas
                  seleccionadas={Array.isArray(formEntrada.hcPracticas) ? formEntrada.hcPracticas : (Array.isArray(formEntrada.practicas) ? formEntrada.practicas : [])}
                  onChange={hcPracticas => setFormEntrada(f => ({ ...f, hcPracticas: [...hcPracticas] }))}
                />
              </Field>
              <Field label="Descripción / evolución">
                <textarea style={{ ...inputStyle, resize: "vertical", minHeight: 70, borderColor: "#BBF7D0" }}
                  value={formEntrada.hcDescripcion || ""}
                  onChange={e => setFormEntrada(f => ({ ...f, hcDescripcion: e.target.value }))}
                  placeholder="Evolución, indicaciones, observaciones..." />
              </Field>
            </div>
          )}

          {/* Botón ficha paciente destacado */}
          {formEntrada.paciente_id && tipoEntrada === "turno" && (
            <div style={{ marginBottom: 8 }}>
              <button type="button" onClick={() => { cerrarModal(); setFichaPacienteId(formEntrada.paciente_id); }}
                style={{ width: "100%", background: "linear-gradient(135deg, #1a6b6b, #145555)", color: "#fff", border: "none", borderRadius: 10, padding: "12px", fontSize: 14, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 10 }}>
                <span style={{ fontSize: 18 }}>📋</span>
                <span>Abrir ficha completa del paciente</span>
                <span style={{ fontSize: 12, opacity: 0.8 }}>HC · Insumos · Ventas · Datos</span>
              </button>
            </div>
          )}

          {/* Acciones rápidas secundarias */}
          {modalEntrada.editando && formEntrada.paciente_id && tipoEntrada === "turno" && (
            <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "8px 12px", marginBottom: 8 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" onClick={async () => {
                  const pac = pacientes.find(p => p.id === formEntrada.paciente_id);
                  const nombre = pac ? `${pac.apellido}, ${pac.nombre}` : "Paciente";
                  await db.agregarRecordatorio({ titulo: `${Array.isArray(formEntrada.practicas) && formEntrada.practicas[0] ? formEntrada.practicas[0] : "Consulta"} · ${nombre}`, fecha: formEntrada.fecha, hora: formEntrada.hora || "09:00", tipo: "control", paciente_id: formEntrada.paciente_id, descripcion: "", completado: false });
                  cerrarModal();
                  alert("✅ Pasado a recordatorio.");
                }} style={{ ...btnSecondary, padding: "5px 10px", fontSize: 12, background: "#EDE9FE", color: "#5B21B6" }}>🔔 Pasar a recordatorio</button>
              </div>

              {mostrarInsumos && (
                <div style={{ marginTop: 10, background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 8, padding: 12 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, alignItems: "end", marginBottom: 8 }}>
                    <Field label="Insumo">
                      <select style={selectStyle} value={insumoActualT.nombre} onChange={e => setInsumoActualT(i => ({ ...i, nombre: e.target.value, precio: precioInsumo(e.target.value, i.especial) }))}>
                        {INSUMOS_LISTA.map(ins => <option key={ins}>{ins}</option>)}
                      </select>
                    </Field>
                    <Field label="Cant."><input type="number" min="1" style={inputStyle} value={insumoActualT.cantidad} onChange={e => setInsumoActualT(i => ({ ...i, cantidad: parseInt(e.target.value)||1 }))} /></Field>
                    <Field label="$"><input type="number" style={inputStyle} value={insumoActualT.precio} onChange={e => setInsumoActualT(i => ({ ...i, precio: e.target.value }))} /></Field>
                    <button type="button" onClick={() => {
                      const nuevo = { ...insumoActualT, id: uid() };
                      const nuevos = [...insumoFormT.insumos, nuevo];
                      const total = nuevos.reduce((s, i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
                      setInsumoFormT(f => ({ ...f, insumos: nuevos, total: total > 0 ? String(total) : f.total }));
                      setInsumoActualT(i => insumoVacio(i.especial));
                    }} style={{ ...btnPrimary, padding: "8px 12px", marginBottom: 14 }}>+</button>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#6B7280", marginBottom: 8, cursor: "pointer" }}>
                    <input type="checkbox" checked={!!insumoActualT.especial} onChange={e => { const esp = e.target.checked; setInsumoActualT(i => ({ ...i, especial: esp, precio: precioInsumo(i.nombre, esp) })); }} />
                    Precio especial (PAMI / Ministerio / Hospitales)
                  </label>
                  {insumoFormT.insumos.map(i => (
                    <div key={i.id} style={{ display: "flex", justifyContent: "space-between", background: "#fff", borderRadius: 6, padding: "4px 8px", marginBottom: 4, fontSize: 12 }}>
                      <span>{i.nombre} x{i.cantidad}{i.precio ? ` · $${parseFloat(i.precio).toLocaleString("es-AR")}` : ""}</span>
                      <button type="button" onClick={() => {
                        const nuevos = insumoFormT.insumos.filter(x => x.id !== i.id);
                        const total = nuevos.reduce((s, x) => s + (parseFloat(x.precio)||0) * (parseInt(x.cantidad)||1), 0);
                        setInsumoFormT(f => ({ ...f, insumos: nuevos, total: total > 0 ? String(total) : "" }));
                      }} style={{ background: "none", border: "none", color: "#DC2626", cursor: "pointer" }}>×</button>
                    </div>
                  ))}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 8 }}>
                    <Field label="Total ($)"><input type="number" style={inputStyle} value={insumoFormT.total} onChange={e => setInsumoFormT(f => ({ ...f, total: e.target.value }))} /></Field>
                    <Field label="Seña ($)"><input type="number" style={inputStyle} value={insumoFormT.seña} onChange={e => {
                      const seña = e.target.value;
                      const total = parseFloat(insumoFormT.total) || 0;
                      const estado = total > 0 && parseFloat(seña) >= total ? "pagado" : "pendiente";
                      setInsumoFormT(f => ({ ...f, seña, estado }));
                    }} /></Field>
                    <Field label="Estado">
                      <select style={selectStyle} value={insumoFormT.estado} onChange={e => setInsumoFormT(f => ({ ...f, estado: e.target.value }))}>
                        <option value="pendiente">Pendiente</option>
                        <option value="pagado">Pagado</option>
                      </select>
                    </Field>
                  </div>
                  <button type="button" onClick={async () => {
                    if (insumoFormT.insumos.length === 0) return alert("Agregá insumos.");
                    await db.agregarCompra({ ...insumoFormT, paciente_id: formEntrada.paciente_id, total: parseFloat(insumoFormT.total)||0, seña: parseFloat(insumoFormT.seña)||0, fecha: formEntrada.fecha });
                    setMostrarInsumos(false);
                    setInsumoFormT({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
                    alert("✅ Insumo guardado.");
                  }} style={{ ...btnPrimary, width: "100%", marginTop: 8, background: "linear-gradient(135deg,#92400E,#D97706)" }}>
                    🛍️ Guardar insumo
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Color personalizado — al pie */}
          <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "8px 12px", marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#555", marginBottom: 6 }}>Color de la entrada</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {COLORES_PRESET.map(c => (
                <button key={c} type="button" onClick={() => setColorEntrada(colorEntrada === c ? "" : c)}
                  style={{ width: 22, height: 22, borderRadius: "50%", background: c, border: colorEntrada === c ? "3px solid #1a1a2e" : "2px solid #fff", boxShadow: "0 0 0 1.5px #ccc", cursor: "pointer", padding: 0 }} />
              ))}
              {colorEntrada && <button type="button" onClick={() => setColorEntrada("")} style={{ fontSize: 11, background: "none", border: "none", color: "#DC2626", cursor: "pointer" }}>✕ Quitar color</button>}
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
            <button type="button" onClick={cerrarModal} style={btnSecondary}>Cancelar</button>
            <button type="button" onClick={guardarEntrada} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}


// ─── PACIENTES ────────────────────────────────────────────────────────────────
// ─── FICHA PACIENTE MODAL ─────────────────────────────────────────────────────
function FichaPaciente({ pacienteId, data, db, usuario, onClose, onAbrirVenta }) {
  const [tab, setTab] = useState("hc");
  const [saving, setSaving] = useState(false);

  // HC state
  const [evModal, setEvModal] = useState(false);
  const [busqHC, setBusqHC] = useState("");
  const [evForm, setEvForm] = useState({ fecha: today(), practicas: [], tipo: "", descripcion: "", profesional: "", adjuntos: [] });
  const [editandoHC, setEditandoHC] = useState(null);
  const [hcEditForm, setHcEditForm] = useState({ fecha: "", tipo: "", descripcion: "", profesional: "", adjuntos: [], adjuntosOriginales: [] });
  const [subiendoAdj, setSubiendoAdj] = useState(false);

  // Insumos state
  const [insumoForm, setInsumoForm] = useState({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
  const [insumoActual, setInsumoActual] = useState(insumoVacio());
  const [verDetalleInsumo, setVerDetalleInsumo] = useState(null);
  const [pagoInsumoForm, setPagoInsumoForm] = useState({ fecha: today(), monto: "", descripcion: "" });

  function saldoCompraFicha(c) {
    const pagos = Array.isArray(c.pagos) ? c.pagos : [];
    const totalPagado = pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
    const señaVieja = pagos.length === 0 ? (parseFloat(c.seña)||0) : 0;
    return (parseFloat(c.total)||0) - totalPagado - señaVieja;
  }

  async function agregarPagoInsumo(compraId) {
    if (!pagoInsumoForm.monto || parseFloat(pagoInsumoForm.monto) <= 0) return alert("Ingresá un monto válido.");
    const c = data.compras.find(x => x.id === compraId);
    if (!c) return;
    const pagos = [...(Array.isArray(c.pagos) ? c.pagos : []), { ...pagoInsumoForm, id: uid() }];
    const totalPagadoNuevo = pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
    const nuevoEstado = totalPagadoNuevo >= (parseFloat(c.total)||0) ? "pagado" : "pendiente";
    const resultado = await db.actualizarCompra({ ...c, pagos, estado: nuevoEstado });
    if (!resultado || !resultado.ok) {
      return alert("⚠️ No se pudo guardar el pago. Puede que falte aplicar una actualización en la base de datos. Probá de nuevo o avisá a soporte.");
    }
    setPagoInsumoForm({ fecha: today(), monto: "", descripcion: "" });
    if (nuevoEstado === "pagado") alert("✅ ¡Insumo saldado completamente!");
  }

  // Venta state
  const [ventaModal, setVentaModal] = useState(false);
  const [ventaForm, setVentaForm] = useState({ fecha: today(), marca_der: "", modelo_der: "", marca_izq: "", modelo_izq: "", precio: "", obraSocialCubre: "", condicion_pago_os: "", saldoPaciente: "", condicion_pago_paciente: "", estado: "seleccion", observaciones: "" });

  // Datos state
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({});

  const pac = data.pacientes.find(p => p.id === pacienteId);
  if (!pac) return null;

  // Historial unificado
  const historia = [...(pac.historia || [])].reverse();
  const comprasPac = data.compras.filter(c => c.paciente_id === pacienteId).map(c => ({
    id: c.id, fecha: c.fecha, _tipo: "compra",
    descripcion: `${(c.insumos||[]).map(i => `${i.nombre} x${i.cantidad}`).join(", ")} · $${(parseFloat(c.total)||0).toLocaleString("es-AR")}`,
    tipo: c.estado === "pagado" ? "✅ Insumo pagado" : "🛍️ Insumo pendiente",
    notas: c.notas
  }));
  const ventasPac = data.ventas.filter(v => v.paciente_id === pacienteId).map(v => ({
    id: v.id, fecha: v.fecha, _tipo: "venta",
    descripcion: `${[v.marca_der, v.modelo_der].filter(Boolean).join(" ")||"Dispositivo"} · $${(parseFloat(v.precio)||0).toLocaleString("es-AR")}`,
    tipo: `🛒 ${COLORES_VENTA[v.estado]?.label || v.estado}${sufijoStockVenta(v, data.stock)}`
  }));
  const todaHC = [...historia.map(e => ({...e,_tipo:"hc"})), ...comprasPac, ...ventasPac]
    .sort((a,b) => (b.fecha||"").localeCompare(a.fecha||""));

  async function agregarEvento() {
    if (!evForm.descripcion) return alert("Escribí una descripción.");
    if (subiendoAdj) return alert("Esperá a que terminen de subir los archivos.");
    setSaving(true);
    try {
      const practicas = Array.isArray(evForm.practicas) ? evForm.practicas : [];
      await db.agregarEntradaHC(pacienteId, {
        ...evForm,
        tipo: practicas.length > 0 ? practicas.join(", ") : (evForm.tipo || "Consulta"),
      });
      setEvModal(false);
      setEvForm({ fecha: today(), practicas: [], tipo: "", descripcion: "", profesional: "", adjuntos: [] });
    } finally { setSaving(false); }
  }

  // Cancelar sin guardar: los archivos recién subidos se borran para no dejar huérfanos
  function cancelarNuevaEvolucion() {
    borrarAdjuntosHC(evForm.adjuntos);
    setEvForm(f => ({ ...f, adjuntos: [] }));
    setEvModal(false);
  }
  function cancelarEdicionHC() {
    const originales = new Set((hcEditForm.adjuntosOriginales || []).map(a => a.path));
    borrarAdjuntosHC((hcEditForm.adjuntos || []).filter(a => !originales.has(a.path)));
    setEditandoHC(null);
  }

  function agregarInsumoItem() {
    if (!insumoActual.nombre) return;
    const nuevo = { ...insumoActual, id: uid() };
    setInsumoForm(f => {
      const nuevos = [...f.insumos, nuevo];
      const total = nuevos.reduce((s,i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
      return { ...f, insumos: nuevos, total: total > 0 ? String(total) : f.total };
    });
    setInsumoActual(i => insumoVacio(i.especial));
  }

  async function guardarInsumo() {
    if (insumoForm.insumos.length === 0) return alert("Agregá al menos un insumo.");
    setSaving(true);
    try {
      await db.agregarCompra({ ...insumoForm, paciente_id: pacienteId, total: parseFloat(insumoForm.total)||0, seña: parseFloat(insumoForm.seña)||0 });
      setInsumoForm({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
      alert("✅ Insumo guardado.");
    } finally { setSaving(false); }
  }

  async function guardarDatos() {
    setSaving(true);
    try {
      await db.actualizarPaciente({ ...pac, ...form });
      setEditando(false);
      alert("✅ Datos actualizados.");
    } finally { setSaving(false); }
  }

  const coloresHC = { hc:{bg:"#F0FDF4",border:"#BBF7D0"}, compra:{bg:"#FEF3C7",border:"#FDE68A"}, venta:{bg:"#E0F2FE",border:"#BAE6FD"} };

  const TABS_FICHA = [
    { id: "hc",      label: "📋 Historia clínica",  color: "#065F46" },
    { id: "insumos", label: "🛍️ Insumos",            color: "#92400E" },
    { id: "ventas",  label: "🛒 Ventas",              color: "#1E40AF" },
    { id: "datos",   label: "👤 Datos del paciente",  color: "#4338CA" },
  ];

  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 680, maxHeight: "90vh", display: "flex", flexDirection: "column", boxShadow: "0 25px 60px rgba(0,0,0,0.3)" }}>
        {/* Header */}
        <div style={{ padding: "18px 22px 14px", borderBottom: "2px solid #F0F0F0", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, color: "#1a1a2e" }}>{pac.apellido}, {pac.nombre}</div>
            <div style={{ fontSize: 12, color: "#888", display: "flex", gap: 10, marginTop: 3, flexWrap: "wrap" }}>
              {pac.dni && <span>DNI: {pac.dni}</span>}
              {(pac.fechaNac || pac.fecha_nac) && calcEdad(pac.fechaNac || pac.fecha_nac) !== null && <span>🎂 {calcEdad(pac.fechaNac || pac.fecha_nac)} años</span>}
              {(pac.obraSocial || pac.obra_social) && <span>🏥 {pac.obraSocial || pac.obra_social}</span>}
              {pac.telefono && <span>📞 {pac.telefono}</span>}
            </div>
          </div>
          <button onClick={onClose} style={{ background: "#F3F4F6", border: "none", borderRadius: 8, width: 34, height: 34, fontSize: 18, cursor: "pointer", color: "#555", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", borderBottom: "1px solid #E5E7EB", padding: "0 16px", overflowX: "auto", overflowY: "hidden", flexShrink: 0 }}>
          {TABS_FICHA.map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} style={{
              background: "none", border: "none", borderBottom: tab === t.id ? `3px solid ${t.color}` : "3px solid transparent",
              color: tab === t.id ? t.color : "#888", fontWeight: tab === t.id ? 700 : 400,
              padding: "10px 14px", fontSize: 13, cursor: "pointer", whiteSpace: "nowrap"
            }}>{t.label}</button>
          ))}
        </div>

        {/* Content */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 20px" }}>

          {/* ── HISTORIA CLÍNICA ── */}
          {tab === "hc" && (
            <div>
              <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "flex-start", gap: 10, marginBottom: 12 }}>
                {todaHC.length > 0 && <BuscadorHC value={busqHC} onChange={setBusqHC} total={todaHC.length} visibles={todaHC.filter(ev => coincideBusqHC(ev, busqHC)).length} />}
                <button onClick={() => { if (evModal) cancelarNuevaEvolucion(); else setEvModal(true); }} style={{ ...btnPrimary, padding: "7px 14px", fontSize: 13, whiteSpace: "nowrap" }}>
                  {evModal ? "▲ Cerrar" : "+ Nueva evolución"}
                </button>
              </div>
              {evModal && (
                <div style={{ background: "#F0FDF4", border: "1.5px solid #BBF7D0", borderRadius: 10, padding: 14, marginBottom: 14 }}>
                  <Field label="Fecha"><input type="date" style={inputStyle} value={evForm.fecha} onChange={e => setEvForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                  <Field label="Prácticas">
                    <SelectorPracticas seleccionadas={evForm.practicas || []} onChange={practicas => setEvForm(f => ({ ...f, practicas }))} />
                  </Field>
                  <Field label="Descripción / evolución *">
                    <textarea style={{ ...inputStyle, resize: "vertical", minHeight: 80 }} value={evForm.descripcion} onChange={e => setEvForm(f => ({ ...f, descripcion: e.target.value }))} placeholder="Evolución, indicaciones, observaciones..." />
                  </Field>
                  <Field label="Profesional">
                    <select style={selectStyle} value={evForm.profesional} onChange={e => setEvForm(f => ({ ...f, profesional: e.target.value }))}>
                      <option value="">— Sin asignar —</option>
                      {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                    </select>
                  </Field>
                  <Field label="Adjuntos (PDF o fotos)">
                    <SelectorAdjuntosHC pacienteId={pacienteId} adjuntos={evForm.adjuntos} onChange={adjuntos => setEvForm(f => ({ ...f, adjuntos }))} onSubiendoChange={setSubiendoAdj} />
                  </Field>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button onClick={cancelarNuevaEvolucion} style={btnSecondary}>Cancelar</button>
                    <button onClick={agregarEvento} disabled={saving || subiendoAdj} style={btnPrimary}>{saving ? "Guardando..." : subiendoAdj ? "Subiendo archivos..." : "Guardar evolución"}</button>
                  </div>
                </div>
              )}
              {todaHC.length === 0
                ? <div style={{ textAlign: "center", color: "#aaa", padding: 30 }}>Sin entradas en la historia clínica</div>
                : todaHC.filter(ev => coincideBusqHC(ev, busqHC)).length === 0
                ? <div style={{ textAlign: "center", color: "#aaa", padding: 30 }}>Ninguna entrada coincide con "{busqHC}"</div>
                : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {todaHC.filter(ev => coincideBusqHC(ev, busqHC)).map(ev => {
                    const c = coloresHC[ev._tipo] || coloresHC.hc;
                    const esHC = ev._tipo === "hc";
                    if (esHC && editandoHC === ev.id) {
                      return (
                        <div key={ev._tipo + ev.id} style={{ background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 8, padding: "10px 14px" }}>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 8 }}>
                            <Field label="Fecha"><input type="date" style={inputStyle} value={hcEditForm.fecha} onChange={e => setHcEditForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                            <Field label="Tipo"><input style={inputStyle} value={hcEditForm.tipo} onChange={e => setHcEditForm(f => ({ ...f, tipo: e.target.value }))} /></Field>
                          </div>
                          <Field label="Descripción"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} value={hcEditForm.descripcion} onChange={e => setHcEditForm(f => ({ ...f, descripcion: e.target.value }))} /></Field>
                          <Field label="Profesional">
                            <select style={selectStyle} value={hcEditForm.profesional} onChange={e => setHcEditForm(f => ({ ...f, profesional: e.target.value }))}>
                              <option value="">— Sin asignar —</option>
                              {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                            </select>
                          </Field>
                          <Field label="Adjuntos (PDF o fotos)">
                            <SelectorAdjuntosHC pacienteId={pacienteId} adjuntos={hcEditForm.adjuntos} onChange={adjuntos => setHcEditForm(f => ({ ...f, adjuntos }))} onSubiendoChange={setSubiendoAdj} />
                          </Field>
                          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
                            <button onClick={cancelarEdicionHC} style={{ ...btnSecondary, fontSize: 12, padding: "5px 10px" }}>Cancelar</button>
                            <button disabled={subiendoAdj} onClick={async () => {
                              await db.actualizarEntradaHC(pacienteId, { id: ev.id, fecha: hcEditForm.fecha, tipo: hcEditForm.tipo, descripcion: hcEditForm.descripcion, profesional: hcEditForm.profesional, adjuntos: hcEditForm.adjuntos || [] });
                              setEditandoHC(null);
                            }} style={{ ...btnPrimary, fontSize: 12, padding: "5px 10px" }}>{subiendoAdj ? "Subiendo..." : "Guardar"}</button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={ev._tipo + ev.id} style={{ background: c.bg, border: `1px solid ${c.border}`, borderRadius: 8, padding: "10px 14px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                          <span style={{ fontSize: 12, fontWeight: 700 }}>{ev.tipo}</span>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ fontSize: 11, color: "#888" }}>{formatFecha(ev.fecha)}</span>
                            {esHC && (
                              <>
                                <button onClick={() => { setEditandoHC(ev.id); setHcEditForm({ fecha: ev.fecha || "", tipo: ev.tipo || "", descripcion: ev.descripcion || "", profesional: ev.profesional || "", adjuntos: ev.adjuntos || [], adjuntosOriginales: ev.adjuntos || [] }); }} title="Editar"
                                  style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, padding: 0, color: "#555" }}>✎</button>
                                <button onClick={() => { if (window.confirm("¿Eliminar esta entrada de la historia clínica?")) db.eliminarEntradaHC(pacienteId, ev.id); }} title="Eliminar"
                                  style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, padding: 0, color: "#DC2626" }}>×</button>
                              </>
                            )}
                          </div>
                        </div>
                        <div style={{ fontSize: 13, color: "#374151" }}>{ev.descripcion}</div>
                        {esHC && <AdjuntosHC adjuntos={ev.adjuntos} />}
                        {ev.profesional && <div style={{ fontSize: 11, color: "#888", marginTop: 3 }}>{ev.profesional}</div>}
                      </div>
                    );
                  })}
                </div>
              }
            </div>
          )}

          {/* ── INSUMOS ── */}
          {tab === "insumos" && (
            <div>
              <div style={{ background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 10, padding: 14, marginBottom: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#92400E", marginBottom: 12 }}>🛍️ Cargar nuevo insumo</div>
                <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, alignItems: "end", marginBottom: 8 }}>
                  <Field label="Insumo">
                    <select style={selectStyle} value={insumoActual.nombre} onChange={e => setInsumoActual(i => ({ ...i, nombre: e.target.value, precio: precioInsumo(e.target.value, i.especial) }))}>
                      {INSUMOS_LISTA.map(ins => <option key={ins}>{ins}</option>)}
                    </select>
                  </Field>
                  <Field label="Cant."><input type="number" min="1" style={inputStyle} value={insumoActual.cantidad} onChange={e => setInsumoActual(i => ({ ...i, cantidad: parseInt(e.target.value)||1 }))} /></Field>
                  <Field label="Precio $"><input type="number" style={inputStyle} value={insumoActual.precio} onChange={e => setInsumoActual(i => ({ ...i, precio: e.target.value }))} /></Field>
                  <button type="button" onClick={agregarInsumoItem} style={{ ...btnPrimary, padding: "8px 12px", marginBottom: 14 }}>+</button>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#6B7280", marginBottom: 8, cursor: "pointer" }}>
                  <input type="checkbox" checked={!!insumoActual.especial} onChange={e => { const esp = e.target.checked; setInsumoActual(i => ({ ...i, especial: esp, precio: precioInsumo(i.nombre, esp) })); }} />
                  Precio especial (PAMI / Ministerio / Hospitales)
                </label>
                {insumoForm.insumos.length > 0 && (
                  <div style={{ marginBottom: 10 }}>
                    {insumoForm.insumos.map(i => (
                      <div key={i.id} style={{ display: "flex", justifyContent: "space-between", background: "#fff", borderRadius: 6, padding: "5px 10px", marginBottom: 4, fontSize: 13 }}>
                        <span>{i.nombre} x{i.cantidad}{i.precio ? ` · $${parseFloat(i.precio).toLocaleString("es-AR")}` : ""}</span>
                        <button type="button" onClick={() => setInsumoForm(f => {
                          const nuevos = f.insumos.filter(x => x.id !== i.id);
                          const total = nuevos.reduce((s,x) => s + (parseFloat(x.precio)||0) * (parseInt(x.cantidad)||1), 0);
                          return { ...f, insumos: nuevos, total: total > 0 ? String(total) : "" };
                        })} style={{ background: "none", border: "none", color: "#DC2626", cursor: "pointer", fontSize: 16 }}>×</button>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                  <Field label="Total ($)"><input type="number" style={inputStyle} value={insumoForm.total} onChange={e => setInsumoForm(f => ({ ...f, total: e.target.value }))} /></Field>
                  <Field label="Seña ($)"><input type="number" style={inputStyle} value={insumoForm.seña} onChange={e => {
                    const seña = e.target.value;
                    const total = parseFloat(insumoForm.total) || 0;
                    const estado = total > 0 && parseFloat(seña) >= total ? "pagado" : "pendiente";
                    setInsumoForm(f => ({ ...f, seña, estado }));
                  }} /></Field>
                  <Field label="Estado">
                    <select style={selectStyle} value={insumoForm.estado} onChange={e => setInsumoForm(f => ({ ...f, estado: e.target.value }))}>
                      <option value="pendiente">Pendiente</option>
                      <option value="pagado">Pagado</option>
                    </select>
                  </Field>
                </div>
                <button onClick={guardarInsumo} disabled={saving} style={{ ...btnPrimary, width: "100%", marginTop: 10, background: "linear-gradient(135deg,#92400E,#D97706)" }}>
                  {saving ? "Guardando..." : "🛍️ Guardar insumo"}
                </button>
              </div>
              {/* Historial insumos */}
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Historial de insumos</div>
              {comprasPac.length === 0
                ? <div style={{ textAlign: "center", color: "#aaa", padding: 20 }}>Sin insumos registrados</div>
                : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.compras.filter(c => c.paciente_id === pacienteId).sort((a,b) => b.fecha.localeCompare(a.fecha)).map(c => {
                    const saldo = saldoCompraFicha(c);
                    const pagos = Array.isArray(c.pagos) ? c.pagos : [];
                    const activo = verDetalleInsumo === c.id;
                    return (
                      <div key={c.id}>
                        <div onClick={() => setVerDetalleInsumo(activo ? null : c.id)}
                          style={{ background: "#FEF3C7", border: `1.5px solid ${activo ? "#92400E" : "#FDE68A"}`, borderRadius: activo ? "8px 8px 0 0" : 8, padding: "10px 14px", cursor: "pointer" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                            <span style={{ fontSize: 12, fontWeight: 700 }}>{saldo <= 0 ? "✅ Pagado" : "🛍️ Pendiente"}</span>
                            <span style={{ fontSize: 11, color: "#888" }}>{formatFecha(c.fecha)}</span>
                          </div>
                          <div style={{ fontSize: 13 }}>{(c.insumos||[]).map(i => `${i.nombre} x${i.cantidad}`).join(", ")}</div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: "#92400E", marginTop: 4 }}>
                            Total: ${(parseFloat(c.total)||0).toLocaleString("es-AR")}
                            {pagos.length > 0 && ` · ${pagos.length} pago${pagos.length !== 1 ? "s" : ""}`}
                            {saldo > 0 && <span style={{ color: "#DC2626" }}> · Debe: ${saldo.toLocaleString("es-AR")}</span>}
                          </div>
                        </div>
                        {activo && (
                          <div style={{ background: "#FFFBEB", border: "1.5px solid #92400E", borderTop: "none", borderRadius: "0 0 8px 8px", padding: "12px 14px" }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: "#92400E", marginBottom: 8 }}>💰 Historial de pagos</div>
                            {pagos.length === 0
                              ? <div style={{ fontSize: 12, color: "#aaa", marginBottom: 10 }}>Sin pagos registrados aún</div>
                              : <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 10 }}>
                                {pagos.map(p => (
                                  <div key={p.id} style={{ display: "flex", justifyContent: "space-between", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: 6, padding: "5px 12px", fontSize: 12 }}>
                                    <span style={{ color: "#888" }}>{formatFecha(p.fecha)}</span>
                                    <span style={{ fontWeight: 700, color: "#065F46" }}>+${parseFloat(p.monto).toLocaleString("es-AR")}</span>
                                    <span style={{ color: "#555" }}>{p.descripcion || "Pago"}</span>
                                  </div>
                                ))}
                              </div>
                            }
                            {saldo > 0 && (
                              <div style={{ background: "#ECFDF5", border: "1px solid #A7F3D0", borderRadius: 8, padding: "8px 10px" }}>
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 2fr auto", gap: 6, alignItems: "end" }}>
                                  <Field label="Fecha"><input type="date" style={inputStyle} value={pagoInsumoForm.fecha} onChange={e => setPagoInsumoForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                                  <Field label="Monto $"><input type="number" style={inputStyle} value={pagoInsumoForm.monto} onChange={e => setPagoInsumoForm(f => ({ ...f, monto: e.target.value }))} /></Field>
                                  <Field label="Descripción"><input style={inputStyle} value={pagoInsumoForm.descripcion} onChange={e => setPagoInsumoForm(f => ({ ...f, descripcion: e.target.value }))} placeholder="Ej: Seña, Saldo final..." /></Field>
                                  <button onClick={() => agregarPagoInsumo(c.id)} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)", padding: "8px 10px", marginBottom: 14 }}>✓</button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              }
            </div>
          )}

          {/* ── VENTAS ── */}
          {tab === "ventas" && (
            <div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                <button onClick={() => setVentaModal(true)} style={btnPrimary}>+ Nueva venta</button>
              </div>
              {ventasPac.length === 0
                ? <div style={{ textAlign: "center", color: "#aaa", padding: 30 }}>Sin ventas registradas</div>
                : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.ventas.filter(v => v.paciente_id === pacienteId).sort((a,b) => b.fecha.localeCompare(a.fecha)).map(v => {
                    const cv = COLORES_VENTA[v.estado] || { bg: "#F3F4F6", color: "#374151", label: v.estado };
                    const pagos = Array.isArray(v.pagos) ? v.pagos : [];
                    const totalPagado = pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
                    const saldo = (parseFloat(v.precio)||0) - totalPagado;
                    return (
                      <div key={v.id} onClick={onAbrirVenta ? () => { onClose(); onAbrirVenta(v.id); } : undefined}
                        title={onAbrirVenta ? "Abrir en Presupuestos para modificar" : undefined}
                        style={{ background: cv.bg, border: `1.5px solid ${cv.color}33`, borderRadius: 10, padding: "12px 14px", cursor: onAbrirVenta ? "pointer" : "default" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                          <div>
                            <span style={{ background: cv.color, color: "#fff", borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700 }}>{cv.label}</span>
                            <div style={{ fontSize: 12, color: "#888", marginTop: 4 }}>{formatFecha(v.fecha)}</div>
                          </div>
                          {v.precio && <div style={{ fontWeight: 700, color: cv.color }}>${parseFloat(v.precio).toLocaleString("es-AR")}</div>}
                        </div>
                        {(v.marca_der || v.marca_izq) && (
                          <div style={{ fontSize: 13, marginTop: 6 }}>
                            {v.marca_der && <div>👂 Der: {[v.marca_der, v.modelo_der].filter(Boolean).join(" ")}</div>}
                            {v.marca_izq && <div>👂 Izq: {[v.marca_izq, v.modelo_izq].filter(Boolean).join(" ")}</div>}
                          </div>
                        )}
                        {saldo > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: "#92400E", marginTop: 4 }}>💰 Saldo: ${saldo.toLocaleString("es-AR")}</div>}
                        {pagos.length > 0 && <div style={{ fontSize: 11, color: "#888" }}>{pagos.length} pago{pagos.length > 1 ? "s" : ""} registrado{pagos.length > 1 ? "s" : ""}</div>}
                        {onAbrirVenta && (
                          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                            <button type="button" onClick={e => { e.stopPropagation(); onClose(); onAbrirVenta(v.id); }}
                              style={{ background: "#fff", color: cv.color, border: `1.5px solid ${cv.color}55`, borderRadius: 8, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                              🧾 Ver / editar en Presupuestos
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              }
            </div>
          )}

          {/* ── MODAL NUEVA VENTA DESDE FICHA ── */}
          {ventaModal && (
            <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.5)", zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
              <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 560, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 20px", borderBottom: "1.5px solid #F0F0F0", position: "sticky", top: 0, background: "#fff", zIndex: 10 }}>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>🛒 Nueva venta / selección</h3>
                  <button onClick={() => setVentaModal(false)} style={{ background: "#F3F4F6", border: "none", borderRadius: 8, width: 30, height: 30, fontSize: 16, cursor: "pointer" }}>×</button>
                </div>
                <div style={{ padding: "16px 20px" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <Field label="Fecha"><input type="date" style={inputStyle} value={ventaForm.fecha} onChange={e => setVentaForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                    <Field label="Estado">
                      <select style={selectStyle} value={ventaForm.estado} onChange={e => setVentaForm(f => ({ ...f, estado: e.target.value }))}>
                        {PIPELINE_STAGES.map(s => <option key={s.key} value={s.key}>{s.icon} {s.label}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div style={{ height: 1, background: "#F0F0F0", margin: "10px 0 12px" }} />
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", marginBottom: 8 }}>👂 Oído derecho</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
                    <Field label="Marca"><input style={inputStyle} value={ventaForm.marca_der} onChange={e => setVentaForm(f => ({ ...f, marca_der: e.target.value }))} /></Field>
                    <Field label="Modelo"><input style={inputStyle} value={ventaForm.modelo_der} onChange={e => setVentaForm(f => ({ ...f, modelo_der: e.target.value }))} /></Field>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", marginBottom: 8 }}>👂 Oído izquierdo</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
                    <Field label="Marca"><input style={inputStyle} value={ventaForm.marca_izq} onChange={e => setVentaForm(f => ({ ...f, marca_izq: e.target.value }))} /></Field>
                    <Field label="Modelo"><input style={inputStyle} value={ventaForm.modelo_izq} onChange={e => setVentaForm(f => ({ ...f, modelo_izq: e.target.value }))} /></Field>
                  </div>
                  <div style={{ height: 1, background: "#F0F0F0", margin: "10px 0 12px" }} />
                  <Field label="Precio total ($)"><input type="number" style={inputStyle} value={ventaForm.precio} onChange={e => setVentaForm(f => ({ ...f, precio: e.target.value }))} /></Field>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <Field label="Monto OS ($)"><input type="number" style={inputStyle} value={ventaForm.obraSocialCubre} onChange={e => setVentaForm(f => ({ ...f, obraSocialCubre: e.target.value }))} /></Field>
                    <Field label="Condición OS">
                      <select style={selectStyle} value={ventaForm.condicion_pago_os} onChange={e => setVentaForm(f => ({ ...f, condicion_pago_os: e.target.value }))}>
                        <option value="">—</option>
                        {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </Field>
                    <Field label="Saldo paciente ($)"><input type="number" style={inputStyle} value={ventaForm.saldoPaciente} onChange={e => setVentaForm(f => ({ ...f, saldoPaciente: e.target.value }))} /></Field>
                    <Field label="Condición paciente">
                      <select style={selectStyle} value={ventaForm.condicion_pago_paciente} onChange={e => setVentaForm(f => ({ ...f, condicion_pago_paciente: e.target.value }))}>
                        <option value="">—</option>
                        {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </Field>
                  </div>
                  <Field label="Observaciones"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={ventaForm.observaciones} onChange={e => setVentaForm(f => ({ ...f, observaciones: e.target.value }))} /></Field>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 12 }}>
                    <button onClick={() => setVentaModal(false)} style={btnSecondary}>Cancelar</button>
                    <button onClick={async () => {
                      setSaving(true);
                      try {
                        await db.agregarVenta({ ...ventaForm, paciente_id: pacienteId });
                        setVentaModal(false);
                        setVentaForm({ fecha: today(), marca_der: "", modelo_der: "", marca_izq: "", modelo_izq: "", precio: "", obraSocialCubre: "", condicion_pago_os: "", saldoPaciente: "", condicion_pago_paciente: "", estado: "seleccion", observaciones: "" });
                      } finally { setSaving(false); }
                    }} disabled={saving} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)" }}>
                      {saving ? "Guardando..." : "🛒 Guardar venta"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── DATOS DEL PACIENTE ── */}
          {tab === "datos" && (
            <div>
              {!editando ? (
                <div>
                  <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                    <button onClick={() => { setForm({ nombre: pac.nombre||"", apellido: pac.apellido||"", dni: pac.dni||"", telefono: pac.telefono||"", email: pac.email||"", direccion: pac.direccion||"", localidad: pac.localidad||"", fechaNac: pac.fechaNac||pac.fecha_nac||"", obraSocial: pac.obraSocial||pac.obra_social||"", nroAfiliado: pac.nroAfiliado||pac.nro_afiliado||"", derivadoPor: pac.derivadoPor||pac.derivado_por||"", diagnostico: pac.diagnostico||"", antecedentes: pac.antecedentes||"", notas: pac.notas||"", audifono_der: pac.audifono_der||pac.audifono||"", audifono_der_anio: pac.audifono_der_anio||"", audifono_izq: pac.audifono_izq||"", audifono_izq_anio: pac.audifono_izq_anio||"", audifono_der_serie: pac.audifono_der_serie||"", audifono_der_fecha: pac.audifono_der_fecha||"", audifono_izq_serie: pac.audifono_izq_serie||"", audifono_izq_fecha: pac.audifono_izq_fecha||"" }); setEditando(true); }} style={{ ...btnSecondary, background: "#EEF2FF", color: "#4338CA" }}>✏️ Editar datos</button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    {[
                      ["Nombre", pac.nombre], ["Apellido", pac.apellido],
                      ["DNI", pac.dni], ["Teléfono", pac.telefono],
                      ["Email", pac.email], ["Obra social", pac.obraSocial || pac.obra_social],
                      ["Nro. afiliado", pac.nroAfiliado || pac.nro_afiliado],
                      ["Dirección", pac.direccion], ["Localidad", pac.localidad],
                      ["Fecha nac.", pac.fechaNac || pac.fecha_nac ? `${formatFecha(pac.fechaNac || pac.fecha_nac)} (${calcEdad(pac.fechaNac || pac.fecha_nac)} años)` : "—"],
                      ["Derivado por", pac.derivadoPor || pac.derivado_por],
                      ["Diagnóstico", pac.diagnostico],
                      ["Acompañante", pac.acompanante_nombre ? `${pac.acompanante_nombre}${pac.acompanante_parentesco ? " · " + pac.acompanante_parentesco : ""}` : null],
                    ].map(([label, val]) => val ? (
                      <div key={label} style={{ background: "#F8FAFC", borderRadius: 8, padding: "8px 12px" }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: "#888", textTransform: "uppercase", marginBottom: 2 }}>{label}</div>
                        <div style={{ fontSize: 13, color: "#1a1a2e" }}>{val}</div>
                      </div>
                    ) : null)}
                  </div>
                  {/* Audífonos */}
                  {(pac.audifono_der || pac.audifono_izq || pac.audifono) && (
                    <div style={{ background: "#EEF2FF", borderRadius: 8, padding: "10px 14px", marginTop: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 6, textTransform: "uppercase" }}>👂 Audífonos actuales</div>
                      {(pac.audifono_der || pac.audifono) && <div style={{ fontSize: 13 }}>Der: {pac.audifono_der || pac.audifono}{detalleAudifono(pac, "der")}</div>}
                      {pac.audifono_izq && <div style={{ fontSize: 13 }}>Izq: {pac.audifono_izq}{detalleAudifono(pac, "izq")}</div>}
                    </div>
                  )}
                  {pac.antecedentes && (
                    <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "10px 14px", marginTop: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#888", marginBottom: 4, textTransform: "uppercase" }}>Antecedentes</div>
                      <div style={{ fontSize: 13 }}>{pac.antecedentes}</div>
                    </div>
                  )}
                  {pac.notas && (
                    <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "10px 14px", marginTop: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#888", marginBottom: 4, textTransform: "uppercase" }}>Notas</div>
                      <div style={{ fontSize: 13 }}>{pac.notas}</div>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <Field label="Nombre"><input style={inputStyle} value={form.nombre||""} onChange={e => setForm(f => ({...f, nombre: e.target.value}))} /></Field>
                    <Field label="Apellido"><input style={inputStyle} value={form.apellido||""} onChange={e => setForm(f => ({...f, apellido: e.target.value}))} /></Field>
                    <Field label="DNI"><input style={inputStyle} value={form.dni||""} onChange={e => setForm(f => ({...f, dni: e.target.value}))} /></Field>
                    <Field label="Teléfono"><input style={inputStyle} value={form.telefono||""} onChange={e => setForm(f => ({...f, telefono: e.target.value}))} /></Field>
                    <Field label="Email"><input style={inputStyle} value={form.email||""} onChange={e => setForm(f => ({...f, email: e.target.value}))} /></Field>
                    <Field label="Fecha nac."><input type="date" style={inputStyle} value={form.fechaNac||form.fecha_nac||""} onChange={e => setForm(f => ({...f, fechaNac: e.target.value}))} /></Field>
                    <Field label="Dirección"><input style={inputStyle} value={form.direccion||""} onChange={e => setForm(f => ({...f, direccion: e.target.value}))} /></Field>
                    <Field label="Localidad"><input style={inputStyle} value={form.localidad||""} onChange={e => setForm(f => ({...f, localidad: e.target.value}))} /></Field>
                    <Field label="Obra social"><SelectObraSocial pacientes={data.pacientes} value={form.obraSocial||form.obra_social||""} onChange={v => setForm(f => ({...f, obraSocial: v}))} /></Field>
                    <Field label="Nro. afiliado"><input style={inputStyle} value={form.nroAfiliado||form.nro_afiliado||""} onChange={e => setForm(f => ({...f, nroAfiliado: e.target.value}))} /></Field>
                  </div>
                  <Field label="Derivado por"><DerivadoPorSelector value={form.derivadoPor||form.derivado_por||""} onChange={v => setForm(f => ({...f, derivadoPor: v}))} /></Field>
                  <Field label="Diagnóstico"><input style={inputStyle} value={form.diagnostico||""} onChange={e => setForm(f => ({...f, diagnostico: e.target.value}))} /></Field>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", margin: "12px 0 8px" }}>👂 Audífonos</div>
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr 80px auto 1fr 80px", gap: 8, alignItems: "center" }}>
                    <span style={{ fontSize: 12, fontWeight: 600 }}>Der:</span>
                    <input style={inputStyle} value={form.audifono_der||""} onChange={e => setForm(f => ({...f, audifono_der: e.target.value}))} placeholder="Marca/Modelo" />
                    <input style={inputStyle} value={form.audifono_der_anio||""} onChange={e => setForm(f => ({...f, audifono_der_anio: e.target.value}))} placeholder="Año" />
                    <span style={{ fontSize: 12, fontWeight: 600 }}>Izq:</span>
                    <input style={inputStyle} value={form.audifono_izq||""} onChange={e => setForm(f => ({...f, audifono_izq: e.target.value}))} placeholder="Marca/Modelo" />
                    <input style={inputStyle} value={form.audifono_izq_anio||""} onChange={e => setForm(f => ({...f, audifono_izq_anio: e.target.value}))} placeholder="Año" />
                  </div>
                  {/* N° de serie y fecha de retiro */}
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr 140px auto 1fr 140px", gap: 8, alignItems: "center", marginTop: 8 }}>
                    <span style={{ fontSize: 11, color: "#777" }}>S/N:</span>
                    <input style={inputStyle} value={form.audifono_der_serie||""} onChange={e => setForm(f => ({...f, audifono_der_serie: e.target.value}))} placeholder="N° de serie" />
                    <input type="date" title="Fecha de retiro (der.)" style={inputStyle} value={form.audifono_der_fecha||""} onChange={e => setForm(f => ({...f, audifono_der_fecha: e.target.value, ...(e.target.value ? { audifono_der_anio: e.target.value.split("-")[0] } : {})}))} />
                    <span style={{ fontSize: 11, color: "#777" }}>S/N:</span>
                    <input style={inputStyle} value={form.audifono_izq_serie||""} onChange={e => setForm(f => ({...f, audifono_izq_serie: e.target.value}))} placeholder="N° de serie" />
                    <input type="date" title="Fecha de retiro (izq.)" style={inputStyle} value={form.audifono_izq_fecha||""} onChange={e => setForm(f => ({...f, audifono_izq_fecha: e.target.value, ...(e.target.value ? { audifono_izq_anio: e.target.value.split("-")[0] } : {})}))} />
                  </div>
                  <div style={{ fontSize: 10, color: "#999", marginTop: 4 }}>La fecha es el día que retiró el audífono (se completa sola desde Stock al marcarlo vendido).</div>
                  <Field label="Antecedentes"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} value={form.antecedentes||""} onChange={e => setForm(f => ({...f, antecedentes: e.target.value}))} /></Field>
                  <Field label="Notas"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} value={form.notas||""} onChange={e => setForm(f => ({...f, notas: e.target.value}))} /></Field>
                  <div style={{ height: 1, background: "#F0F0F0", margin: "8px 0 12px" }} />
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", marginBottom: 8 }}>👥 Acompañante</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <Field label="Nombre y apellido"><input style={inputStyle} value={form.acompanante_nombre||""} onChange={e => setForm(f => ({...f, acompanante_nombre: e.target.value}))} placeholder="Ej: María García" /></Field>
                    <Field label="Parentesco">
                      <select style={selectStyle} value={form.acompanante_parentesco||""} onChange={e => setForm(f => ({...f, acompanante_parentesco: e.target.value}))}>
                        <option value="">— Sin especificar —</option>
                        <option>Cónyuge / Pareja</option><option>Hijo/a</option><option>Padre / Madre</option>
                        <option>Hermano/a</option><option>Nieto/a</option><option>Cuidador/a</option>
                        <option>Otro familiar</option><option>Otro</option>
                      </select>
                    </Field>
                  </div>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 12 }}>
                    <button onClick={() => setEditando(false)} style={btnSecondary}>Cancelar</button>
                    <button onClick={guardarDatos} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar cambios"}</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


function Pacientes({ data, db, usuario, pacienteAEditar, onPacienteEditado, onAbrirVenta }) {
  const [modal, setModal] = useState(null);
  const [verHC, setVerHC] = useState(null);
  const [busqHCModal, setBusqHCModal] = useState("");
  useEffect(() => { setBusqHCModal(""); }, [verHC]);
  const [verRapido, setVerRapido] = useState(null);
  const [fichaAbierta, setFichaAbierta] = useState(null);

  const [busqueda, setBusqueda] = useState("");
  const [filtroEtiqueta, setFiltroEtiqueta] = useState("");
  const [filtroOS, setFiltroOS] = useState("");
  const [filtroDerivante, setFiltroDerivante] = useState("");
  const { items: externos } = useDerivadores(); // catálogo de obras sociales y profesionales derivantes
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    nombre: "", apellido: "", dni: "", fechaNac: "", telefono: "", email: "",
    direccion: "", localidad: "",
    obraSocial: "", nroAfiliado: "", diagnostico: "", antecedentes: "", notas: "",
    derivadoPor: "", audifono: "",
    audifono_der: "", audifono_der_anio: "", audifono_izq: "", audifono_izq_anio: "",
    audifono_der_serie: "", audifono_der_fecha: "", audifono_izq_serie: "", audifono_izq_fecha: "",
    etiquetas: []
  });
  const [evModal, setEvModal] = useState(false);
  const [evForm, setEvForm] = useState({ fecha: today(), tipo: "consulta", descripcion: "", profesional: "", adjuntos: [] });
  const [subiendoAdj, setSubiendoAdj] = useState(false);
  const [editandoHC, setEditandoHC] = useState(null); // id de la entrada HC en edición
  const [hcEditForm, setHcEditForm] = useState({ fecha: "", tipo: "", descripcion: "", profesional: "", adjuntos: [], adjuntosOriginales: [] });
  const [insumoModal, setInsumoModal] = useState(false);
  const [ventaModal, setVentaModal] = useState(false);
  const [ventaForm, setVentaForm] = useState({ fecha: today(), marca_der: "", modelo_der: "", marca_izq: "", modelo_izq: "", precio: "", obraSocialCubre: "", condicion_pago_os: "", saldoPaciente: "", condicion_pago_paciente: "", estado: "presupuestado", observaciones: "" });
  const [editPacModal, setEditPacModal] = useState(false);
  const [insumoForm, setInsumoForm] = useState({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
  const [insumoActual, setInsumoActual] = useState(insumoVacio());

  const [etiquetasCustom] = useState(() => {
    try { return JSON.parse(localStorage.getItem("etiquetas_custom") || "[]"); } catch { return []; }
  });
  const todasEtiquetas = [...ETIQUETAS_DEFAULT, ...etiquetasCustom];

  const pacientes = data.pacientes.filter(p => {
    const matchBusqueda = busqueda === "" || normalizar(`${p.nombre} ${p.apellido} ${p.dni || ""}`).includes(normalizar(busqueda));
    const matchEtiqueta = filtroEtiqueta === "" || (p.etiquetas || []).includes(filtroEtiqueta);
    const osPac = (p.obraSocial || p.obra_social || "").trim();
    const matchOS = filtroOS === "" || (filtroOS === "__particular__" ? (osPac === "" || OS_NO_VALIDAS.includes(claveOS(osPac))) : coincideFiltro(osPac, filtroOS));
    const derPac = (p.derivadoPor || p.derivado_por || "").trim();
    const matchDer = filtroDerivante === "" || (filtroDerivante === "__sin__" ? derPac === "" : coincideDerivante(derPac, filtroDerivante));
    return matchBusqueda && matchEtiqueta && matchOS && matchDer;
  });

  // Opciones de filtro: catálogo completo (sección Derivadores / Obras sociales) + lo cargado en las fichas.
  // Coincidencia sin mayúsculas/acentos; el texto de la ficha puede contener el nombre del catálogo
  // (ej: "LICITACIÓN Ministerio" coincide con "Ministerio").
  function coincideFiltro(valorPac, clave) {
    const v = normalizar(valorPac || "").trim();
    return v !== "" && (v === clave || v.includes(clave) || separarOS(v).some(x => claveOS(x) === clave));
  }
  function armarOpciones(nombresCatalogo, campoA, campoB) {
    const mapa = new Map();
    nombresCatalogo.forEach(nom => {
      const vals = campoA === "obraSocial" ? separarOS(nom) : [(nom || "").trim()];
      vals.forEach(val => {
        const k = campoA === "obraSocial" ? claveOS(val) : normalizar(val);
        if (k && !(campoA === "obraSocial" && OS_NO_VALIDAS.includes(k)) && !mapa.has(k)) mapa.set(k, { key: k, label: val });
      });
    });
    data.pacientes.forEach(p => {
      const crudo = (p[campoA] || p[campoB] || "").trim();
      // Obras sociales combinadas ("IAPOS y OSDE") cuentan como opciones separadas
      const vals = campoA === "obraSocial" ? separarOS(crudo) : (crudo ? [crudo] : []);
      vals.forEach(val => {
        const k = campoA === "obraSocial" ? claveOS(val) : normalizar(val);
        if (k && !(campoA === "obraSocial" && OS_NO_VALIDAS.includes(k)) && !mapa.has(k)) mapa.set(k, { key: k, label: val });
      });
    });
    return [...mapa.values()]
      .map(o => ({ ...o, n: data.pacientes.filter(p => coincideFiltro(p[campoA] || p[campoB], o.key)).length }))
      .sort((a,b) => a.label.localeCompare(b.label, "es"));
  }
  const opcionesOS = armarOpciones(externos.filter(x => x.tipo === "obra_social").map(x => x.nombre), "obraSocial", "obra_social");
  // Derivantes: agrupa variantes del mismo médico ("Dra Principi" ↔ "Daniela Principi") con coincideDerivante.
  // El value de cada opción es el nombre a mostrar (el más completo del grupo, priorizando el catálogo).
  function armarOpcionesDerivante() {
    const grupos = [];
    const sumar = (nom, deCatalogo) => {
      const t = (nom || "").trim();
      if (!t) return;
      const g = grupos.find(x => coincideDerivante(t, x.label));
      if (!g) { grupos.push({ label: t, deCatalogo }); return; }
      if (!g.deCatalogo && palabrasDerivante(t).length > palabrasDerivante(g.label).length) g.label = t;
    };
    externos.filter(x => x.tipo !== "obra_social").forEach(x => sumar(x.nombre, true));
    data.pacientes.forEach(p => sumar(p.derivadoPor || p.derivado_por, false));
    return grupos
      .map(g => ({ key: g.label, label: g.label, n: data.pacientes.filter(p => coincideDerivante(p.derivadoPor || p.derivado_por || "", g.label)).length }))
      .filter(o => o.n > 0 || externos.some(x => x.nombre === o.label))
      .sort((a,b) => a.label.localeCompare(b.label, "es"));
  }
  const opcionesDerivante = armarOpcionesDerivante();

  async function guardar() {
    if (!form.nombre || !form.apellido) return alert("Nombre y apellido son obligatorios.");
    setSaving(true);
    try {
      const etiquetas = Array.isArray(form.etiquetas) ? [...form.etiquetas] : [];
      const payload = { ...form, etiquetas, email: form.email || "" };
      if (modal === "nuevo") {
        await db.agregarPaciente({ ...payload, historia: [] });
      } else {
        const pacExistente = data.pacientes.find(p => p.id === modal) || {};
        await db.actualizarPaciente({ ...pacExistente, ...payload, etiquetas });
      }
      setModal(null);
    } finally { setSaving(false); }
  }

  function editar(p) {
    setForm({
      nombre: p.nombre, apellido: p.apellido, dni: p.dni || "", fechaNac: p.fechaNac || p.fecha_nac || "",
      telefono: p.telefono || "", email: p.email || "",
      direccion: p.direccion || "", localidad: p.localidad || "",
      obraSocial: p.obraSocial || p.obra_social || "",
      nroAfiliado: p.nroAfiliado || p.nro_afiliado || "", diagnostico: p.diagnostico || "",
      antecedentes: p.antecedentes || "", notas: p.notas || "",
      derivadoPor: p.derivadoPor || p.derivado_por || "",
      audifono: p.audifono || "",
      audifono_der: p.audifono_der || p.audifono || "",
      audifono_der_anio: p.audifono_der_anio || "",
      audifono_izq: p.audifono_izq || "",
      audifono_izq_anio: p.audifono_izq_anio || "",
      audifono_der_serie: p.audifono_der_serie || "", audifono_der_fecha: p.audifono_der_fecha || "",
      audifono_izq_serie: p.audifono_izq_serie || "", audifono_izq_fecha: p.audifono_izq_fecha || "",
      etiquetas: Array.isArray(p.etiquetas) ? [...p.etiquetas] : [],
      acompanante_nombre: p.acompanante_nombre || "",
      acompanante_parentesco: p.acompanante_parentesco || "",
    });
    setModal(p.id);
  }

  useEffect(() => {
    if (pacienteAEditar) {
      const p = data.pacientes.find(x => x.id === pacienteAEditar);
      if (p) { editar(p); if (onPacienteEditado) onPacienteEditado(); }
    }
  }, [pacienteAEditar]);

  async function agregarEvento() {
    if (!evForm.descripcion) return alert("Escribí una descripción.");
    setSaving(true);
    try {
      const practicas = Array.isArray(evForm.practicas) ? evForm.practicas : [];
      if (subiendoAdj) { alert("Esperá a que terminen de subir los archivos."); return; }
      await db.agregarEntradaHC(verHC, {
        ...evForm,
        tipo: practicas.length > 0 ? practicas.join(", ") : (evForm.tipo || "Consulta"),
      });
      setEvModal(false);
      setEvForm({ fecha: today(), tipo: "consulta", practicas: [], descripcion: "", profesional: "", adjuntos: [] });
    } finally { setSaving(false); }
  }

  // Cancelar sin guardar: los archivos recién subidos se borran para no dejar huérfanos
  function cancelarNuevaEvolucion() {
    borrarAdjuntosHC(evForm.adjuntos);
    setEvForm(f => ({ ...f, adjuntos: [] }));
    setEvModal(false);
  }
  function cancelarEdicionHC() {
    const originales = new Set((hcEditForm.adjuntosOriginales || []).map(a => a.path));
    borrarAdjuntosHC((hcEditForm.adjuntos || []).filter(a => !originales.has(a.path)));
    setEditandoHC(null);
  }

  function agregarInsumoItem() {
    if (!insumoActual.nombre) return;
    const nuevo = { ...insumoActual, id: uid() };
    setInsumoForm(f => {
      const nuevos = [...f.insumos, nuevo];
      const total = nuevos.reduce((s, i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
      return { ...f, insumos: nuevos, total: total > 0 ? String(total) : f.total };
    });
    setInsumoActual(i => insumoVacio(i.especial));
  }

  function quitarInsumoItem(id) {
    setInsumoForm(f => {
      const nuevos = f.insumos.filter(i => i.id !== id);
      const nuevoTotal = nuevos.reduce((s, i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
      return { ...f, insumos: nuevos, total: nuevoTotal > 0 ? String(nuevoTotal) : "" };
    });
  }

  async function guardarInsumo() {
    if (!verHC) return;
    if (insumoForm.insumos.length === 0) return alert("Agregá al menos un insumo.");
    setSaving(true);
    try {
      await db.agregarCompra({
        ...insumoForm,
        paciente_id: verHC,
        total: parseFloat(insumoForm.total) || 0,
        seña: parseFloat(insumoForm.seña) || 0,
      });
      setInsumoModal(false);
      setInsumoForm({ fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "" });
    } finally { setSaving(false); }
  }

  async function guardarVentaHC() {
    if (!verHC) return;
    setSaving(true);
    try {
      await db.agregarVenta({ ...ventaForm, paciente_id: verHC });
      setVentaModal(false);
      setVentaForm({ fecha: today(), marca_der: "", modelo_der: "", marca_izq: "", modelo_izq: "", precio: "", obraSocialCubre: "", condicion_pago_os: "", saldoPaciente: "", condicion_pago_paciente: "", estado: "presupuestado", observaciones: "" });
    } finally { setSaving(false); }
  }

  async function guardarEditPac() {
    const pac = data.pacientes.find(p => p.id === verHC);
    if (!pac) return;
    setSaving(true);
    try {
      await db.actualizarPaciente({ ...pac, ...form });
      setEditPacModal(false);
    } finally { setSaving(false); }
  }

  const pacienteHC = data.pacientes.find(p => p.id === verHC);
  const TIPO_HC = { consulta: "🩺", estudio: "📋", adaptacion: "👂", venta: "🛒", otro: "📌" };

  return (
    <div>
      {/* Barra de búsqueda y filtros */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input style={{ ...inputStyle, maxWidth: 300 }} placeholder="Buscar por nombre o DNI..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />
            <select style={{ ...selectStyle, maxWidth: 210, borderColor: filtroOS ? "#4338CA" : undefined }} value={filtroOS} onChange={e => setFiltroOS(e.target.value)}>
              <option value="">🏥 Todas las obras sociales</option>
              <option value="__particular__">Particular / sin obra social</option>
              {opcionesOS.map(o => <option key={o.key} value={o.key}>{o.label} ({o.n})</option>)}
            </select>
            <select style={{ ...selectStyle, maxWidth: 210, borderColor: filtroDerivante ? "#4338CA" : undefined }} value={filtroDerivante} onChange={e => setFiltroDerivante(e.target.value)}>
              <option value="">👨‍⚕️ Todos los derivantes</option>
              <option value="__sin__">Sin derivante</option>
              {opcionesDerivante.map(o => <option key={o.key} value={o.key}>{o.label} ({o.n})</option>)}
            </select>
            {(filtroOS || filtroDerivante) && (
              <span style={{ fontSize: 12, color: "#4338CA", fontWeight: 600 }}>
                {pacientes.length} paciente{pacientes.length !== 1 ? "s" : ""}
                <button onClick={() => { setFiltroOS(""); setFiltroDerivante(""); }} style={{ marginLeft: 6, background: "none", border: "none", color: "#888", cursor: "pointer", fontSize: 12, textDecoration: "underline" }}>limpiar</button>
              </span>
            )}
          </div>
        </div>
        <button onClick={() => {
          setForm({ nombre: "", apellido: "", dni: "", fechaNac: "", telefono: "", email: "", direccion: "", localidad: "", obraSocial: "", nroAfiliado: "", diagnostico: "", antecedentes: "", notas: "", derivadoPor: "", audifono: "", etiquetas: [] });
          setModal("nuevo");
        }} style={btnPrimary}>+ Nuevo paciente</button>
      </div>

      {pacientes.length === 0
        ? <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}><div style={{ fontSize: 40 }}>👤</div><div>No hay pacientes</div></div>
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {pacientes.map(p => {
            const abierto = verRapido === p.id;
            const turnosPac = data.turnos.filter(t => t.paciente_id === p.id).sort((a,b) => (b.fecha+b.hora).localeCompare(a.fecha+a.hora));
            const proximoTurno = data.turnos.filter(t => t.paciente_id === p.id && t.fecha >= today() && !ESTADOS_OCULTOS.includes(t.estado)).sort((a,b) => (a.fecha+a.hora).localeCompare(b.fecha+b.hora))[0];
            const saldo = data.compras.filter(c => c.paciente_id === p.id && c.estado === "pendiente").reduce((s,c) => s + ((parseFloat(c.total)||0) - (parseFloat(c.seña)||0)), 0);
            return (
            <div key={p.id} style={{ background: "#fff", border: `1.5px solid ${abierto ? "#6366F1" : "#F0F0F0"}`, borderRadius: 12, overflow: "hidden", transition: "border-color 0.15s" }}>
              {/* Header siempre visible — click para expandir */}
              <div onClick={() => setVerRapido(abierto ? null : p.id)} style={{ padding: "14px 16px", cursor: "pointer", display: "flex", gap: 12, alignItems: "center" }}>
                <div style={{ width: 42, height: 42, borderRadius: "50%", background: abierto ? "#EEF2FF" : "#F8FAFC", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 15, color: "#4338CA", flexShrink: 0, border: abierto ? "2px solid #6366F1" : "2px solid #E5E7EB" }}>
                  {(p.nombre?.[0] || "?")}{(p.apellido?.[0] || "?")}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>{p.apellido}, {p.nombre}</div>
                  <div style={{ fontSize: 12, color: "#888", display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {p.dni && <span>DNI: {p.dni}</span>}
                    {(p.obraSocial || p.obra_social) && <span>🏥 {p.obraSocial || p.obra_social}</span>}
                    {(p.fechaNac || p.fecha_nac) && (p.fechaNac || p.fecha_nac) && <span>{calcEdad(p.fechaNac || p.fecha_nac) ?? ""} años</span>}
                    {proximoTurno && <span style={{ color: "#4338CA" }}>📅 {formatFecha(proximoTurno.fecha)} {proximoTurno.hora?.slice(0,5)}</span>}
                    {saldo > 0 && <span style={{ color: "#D97706", fontWeight: 600 }}>💰 Debe ${saldo.toLocaleString("es-AR")}</span>}
                  </div>
                </div>
                {/* Etiquetas */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 3, maxWidth: 120 }}>
                  {(p.etiquetas || []).slice(0,2).map(eid => {
                    const et = getEtiquetaInfo(eid);
                    return et ? <EtiquetaBadge key={eid} etiqueta={et} /> : null;
                  })}
                </div>
                <span style={{ fontSize: 16, color: "#aaa", flexShrink: 0 }}>{abierto ? "▲" : "▼"}</span>
              </div>

              {/* Panel expandido con todos los datos */}
              {abierto && (
                <div style={{ borderTop: "1px solid #F0F0F0", padding: "14px 16px", background: "#FAFBFF" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12, alignItems: "start" }}>
                    {/* Contacto */}
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 6, textTransform: "uppercase" }}>Contacto</div>
                      <div style={{ fontSize: 13, color: "#555", display: "flex", alignItems: "center", gap: 4, marginBottom: 3 }}>
                        📞 {p.telefono || "—"} {p.telefono && <CopyButton text={p.telefono} label="tel" />}
                      </div>
                      <div style={{ fontSize: 13, color: "#555", display: "flex", alignItems: "center", gap: 4 }}>
                        ✉️ {p.email || "—"} {p.email && <CopyButton text={p.email} label="email" />}
                      </div>
                    </div>
                    {/* Cobertura */}
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 6, textTransform: "uppercase" }}>Cobertura</div>
                      <div style={{ fontSize: 13, color: "#555", marginBottom: 3 }}>🏥 {p.obraSocial || p.obra_social || "Particular"}</div>
                      {(p.nroAfiliado || p.nro_afiliado) && <div style={{ fontSize: 12, color: "#888" }}>Nro: {p.nroAfiliado || p.nro_afiliado}</div>}
                      {(p.fechaNac || p.fecha_nac) && (
                        <div style={{ fontSize: 12, color: "#888" }}>
                          Nac: {formatFecha(p.fechaNac || p.fecha_nac)}
                          {calcEdad(p.fechaNac || p.fecha_nac) !== null ? ` · ${calcEdad(p.fechaNac || p.fecha_nac)} años` : ""}
                        </div>
                      )}
                    </div>
                    {/* Clínico */}
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 6, textTransform: "uppercase" }}>Clínico</div>
                      {p.diagnostico && <div style={{ fontSize: 13, color: "#555", marginBottom: 3 }}>🩺 {p.diagnostico}</div>}
                      {p.audifono && <div style={{ fontSize: 13, color: "#555", marginBottom: 3 }}>👂 {p.audifono}</div>}
                      {(p.derivadoPor || p.derivado_por) && <div style={{ fontSize: 12, color: "#888" }}>Derivado: {p.derivadoPor || p.derivado_por}</div>}
                      {!p.diagnostico && !p.audifono && <div style={{ fontSize: 12, color: "#aaa" }}>Sin datos clínicos</div>}
                    </div>
                    {/* Turnos */}
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 6, textTransform: "uppercase" }}>Próximo turno</div>
                      {proximoTurno ? (
                        <div style={{ fontSize: 12, color: "#555" }}>
                          <span style={{ fontWeight: 600 }}>{formatFecha(proximoTurno.fecha)}</span> {proximoTurno.hora?.slice(0,5)} · {proximoTurno.motivo || (Array.isArray(proximoTurno.practicas) && proximoTurno.practicas[0]) || "—"}
                          {proximoTurno.profesional && <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>{proximoTurno.profesional}</div>}
                        </div>
                      ) : (
                        <div style={{ fontSize: 12, color: "#aaa" }}>Sin turno próximo</div>
                      )}
                      {turnosPac.length > 0 && <div style={{ fontSize: 10, color: "#aaa", marginTop: 4 }}>{turnosPac.length} turno{turnosPac.length !== 1 ? "s" : ""} en total</div>}
                    </div>
                  </div>

                  {/* Acompañante */}
                  {(p.acompanante_nombre) && (
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0", marginBottom: 8 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 4, textTransform: "uppercase" }}>👥 Acompañante</div>
                      <div style={{ fontSize: 13 }}>{p.acompanante_nombre}{p.acompanante_parentesco ? ` · ${p.acompanante_parentesco}` : ""}</div>
                    </div>
                  )}
                  {/* Antecedentes y notas si existen */}
                  {(p.antecedentes || p.notas) && (
                    <div style={{ background: "#fff", borderRadius: 8, padding: "10px 12px", border: "1px solid #F0F0F0", marginBottom: 12 }}>
                      {p.antecedentes && <div style={{ fontSize: 13, color: "#555", marginBottom: 4 }}><span style={{ fontWeight: 600 }}>Antecedentes:</span> {p.antecedentes}</div>}
                      {p.notas && <div style={{ fontSize: 13, color: "#555" }}><span style={{ fontWeight: 600 }}>Notas:</span> {p.notas}</div>}
                    </div>
                  )}

                  {/* Etiquetas completas */}
                  {(p.etiquetas || []).length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 12 }}>
                      {(p.etiquetas || []).map(eid => {
                        const et = getEtiquetaInfo(eid);
                        return et ? <EtiquetaBadge key={eid} etiqueta={et} /> : null;
                      })}
                    </div>
                  )}

                  {/* Botones */}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => setFichaAbierta(p.id)} style={{ ...btnPrimary, padding: "7px 12px", fontSize: 12, flex: 1 }}>📋 Ficha paciente</button>
                    <button onClick={() => editar(p)} style={{ ...btnSecondary, padding: "7px 12px", fontSize: 12 }}>✏️ Editar</button>
                    <button onClick={() => { if (window.confirm("¿Eliminar?")) db.eliminarPaciente(p.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 8, padding: "7px 10px", fontSize: 12, cursor: "pointer" }}>✕</button>
                  </div>
                </div>
              )}
            </div>
            );
          })}
        </div>}

      {/* Modal nuevo/editar paciente */}
      {modal && (
        <Modal title={modal === "nuevo" ? "Nuevo paciente" : "Editar paciente"} onClose={() => setModal(null)}>

          {/* ── Datos personales ── */}
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Datos personales</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
            <Field label="Nombre *"><input style={inputStyle} value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} /></Field>
            <Field label="Apellido *"><input style={inputStyle} value={form.apellido} onChange={e => setForm(f => ({ ...f, apellido: e.target.value }))} /></Field>
            <Field label="DNI"><input style={inputStyle} value={form.dni} onChange={e => setForm(f => ({ ...f, dni: e.target.value }))} /></Field>
            <Field label="Fecha de nacimiento"><input type="date" style={inputStyle} value={form.fechaNac} onChange={e => setForm(f => ({ ...f, fechaNac: e.target.value }))} /></Field>
            <Field label="Teléfono"><input style={inputStyle} value={form.telefono} onChange={e => setForm(f => ({ ...f, telefono: e.target.value }))} /></Field>
            <Field label="Email"><input type="email" style={inputStyle} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="ejemplo@mail.com" /></Field>
            <Field label="Dirección"><input style={inputStyle} value={form.direccion||""} onChange={e => setForm(f => ({ ...f, direccion: e.target.value }))} /></Field>
            <Field label="Localidad"><input style={inputStyle} value={form.localidad||""} onChange={e => setForm(f => ({ ...f, localidad: e.target.value }))} /></Field>
          </div>

          {/* ── Cobertura ── */}
          <div style={{ height: 1, background: "#F0F0F0", margin: "12px 0 14px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Cobertura</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
            <Field label="Obra social"><SelectObraSocial pacientes={data.pacientes} value={form.obraSocial} onChange={v => setForm(f => ({ ...f, obraSocial: v }))} /></Field>
            <Field label="Nro. afiliado"><input style={inputStyle} value={form.nroAfiliado} onChange={e => setForm(f => ({ ...f, nroAfiliado: e.target.value }))} /></Field>
          </div>

          {/* ── Derivación ── */}
          <div style={{ height: 1, background: "#F0F0F0", margin: "12px 0 14px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Derivación</div>
          <Field label="Derivado por">
            <DerivadoPorSelector
              value={form.derivadoPor || ""}
              onChange={v => setForm(f => ({ ...f, derivadoPor: v }))}
            />
          </Field>

          {/* ── Clínico ── */}
          <div style={{ height: 1, background: "#F0F0F0", margin: "12px 0 14px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Datos clínicos</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Diagnóstico audiológico"><input style={inputStyle} value={form.diagnostico} onChange={e => setForm(f => ({ ...f, diagnostico: e.target.value }))} /></Field>
            <div style={{ gridColumn: "span 2" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>👂 Audífonos actuales</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 80px 1fr 1fr 80px", gap: 8 }}>
                <div style={{ gridColumn: "span 6", display: "grid", gridTemplateColumns: "auto 1fr 80px auto 1fr 80px", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "#555" }}>🦻 Der:</span>
                  <input style={inputStyle} value={form.audifono_der || ""} onChange={e => setForm(f => ({ ...f, audifono_der: e.target.value }))} placeholder="Marca / Modelo" />
                  <input style={inputStyle} value={form.audifono_der_anio || ""} onChange={e => setForm(f => ({ ...f, audifono_der_anio: e.target.value }))} placeholder="Año" />
                  <span style={{ fontSize: 12, fontWeight: 600, color: "#555" }}>🦻 Izq:</span>
                  <input style={inputStyle} value={form.audifono_izq || ""} onChange={e => setForm(f => ({ ...f, audifono_izq: e.target.value }))} placeholder="Marca / Modelo" />
                  <input style={inputStyle} value={form.audifono_izq_anio || ""} onChange={e => setForm(f => ({ ...f, audifono_izq_anio: e.target.value }))} placeholder="Año" />
                </div>
                {/* N° de serie y fecha de retiro */}
                <div style={{ display: "grid", gridTemplateColumns: "auto 1fr 140px auto 1fr 140px", gap: 8, alignItems: "center", marginTop: 8 }}>
                  <span style={{ fontSize: 11, color: "#777" }}>S/N:</span>
                  <input style={inputStyle} value={form.audifono_der_serie||""} onChange={e => setForm(f => ({...f, audifono_der_serie: e.target.value}))} placeholder="N° de serie" />
                  <input type="date" title="Fecha de retiro (der.)" style={inputStyle} value={form.audifono_der_fecha||""} onChange={e => setForm(f => ({...f, audifono_der_fecha: e.target.value, ...(e.target.value ? { audifono_der_anio: e.target.value.split("-")[0] } : {})}))} />
                  <span style={{ fontSize: 11, color: "#777" }}>S/N:</span>
                  <input style={inputStyle} value={form.audifono_izq_serie||""} onChange={e => setForm(f => ({...f, audifono_izq_serie: e.target.value}))} placeholder="N° de serie" />
                  <input type="date" title="Fecha de retiro (izq.)" style={inputStyle} value={form.audifono_izq_fecha||""} onChange={e => setForm(f => ({...f, audifono_izq_fecha: e.target.value, ...(e.target.value ? { audifono_izq_anio: e.target.value.split("-")[0] } : {})}))} />
                </div>
                <div style={{ fontSize: 10, color: "#999", marginTop: 4 }}>La fecha es el día que retiró el audífono (se completa sola desde Stock al marcarlo vendido).</div>
              </div>
            </div>
          </div>
          <Field label="Antecedentes"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} value={form.antecedentes} onChange={e => setForm(f => ({ ...f, antecedentes: e.target.value }))} /></Field>
          <Field label="Notas"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} /></Field>

          {/* ── Acompañante ── */}
          <div style={{ height: 1, background: "#F0F0F0", margin: "12px 0 14px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>👥 Acompañante</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Nombre y apellido">
              <input style={inputStyle} value={form.acompanante_nombre||""} onChange={e => setForm(f => ({ ...f, acompanante_nombre: e.target.value }))} placeholder="Ej: María García" />
            </Field>
            <Field label="Parentesco">
              <select style={selectStyle} value={form.acompanante_parentesco||""} onChange={e => setForm(f => ({ ...f, acompanante_parentesco: e.target.value }))}>
                <option value="">— Sin especificar —</option>
                <option>Cónyuge / Pareja</option>
                <option>Hijo/a</option>
                <option>Padre / Madre</option>
                <option>Hermano/a</option>
                <option>Nieto/a</option>
                <option>Cuidador/a</option>
                <option>Otro familiar</option>
                <option>Otro</option>
              </select>
            </Field>
          </div>

          {/* ── Etiquetas ── */}
          <div style={{ height: 1, background: "#F0F0F0", margin: "12px 0 14px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Etiquetas</div>
          <EtiquetasInline
            seleccionadas={form.etiquetas || []}
            onChange={nuevas => setForm(f => ({ ...f, etiquetas: [...nuevas] }))}
          />

          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
            <button onClick={() => setModal(null)} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar paciente"}</button>
          </div>
        </Modal>
      )}

      {/* Historia clínica */}
      {fichaAbierta && (
        <FichaPaciente
          pacienteId={fichaAbierta}
          data={data}
          db={db}
          usuario={usuario}
          onClose={() => setFichaAbierta(null)}
          onAbrirVenta={onAbrirVenta}
        />
      )}

      {verHC && pacienteHC && (
        <Modal title={`Historia clínica · ${pacienteHC.apellido}, ${pacienteHC.nombre}`} onClose={() => setVerHC(null)}>
          <div style={{ background: "#F8FAFC", borderRadius: 10, padding: "12px 16px", marginBottom: 16, fontSize: 13 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 8 }}>
              <div><b>DNI:</b> {pacienteHC.dni || "—"}</div>
              <div><b>Nacimiento:</b> {formatFecha(pacienteHC.fechaNac || pacienteHC.fecha_nac)}{calcEdad(pacienteHC.fechaNac || pacienteHC.fecha_nac) !== null ? ` (${calcEdad(pacienteHC.fechaNac || pacienteHC.fecha_nac)} años)` : ""}</div>
              <div style={{ display: "flex", alignItems: "center" }}>
                <b>Teléfono:</b>&nbsp;{pacienteHC.telefono || "—"}
                {pacienteHC.telefono && <CopyButton text={pacienteHC.telefono} label="teléfono" />}
              </div>
              <div style={{ display: "flex", alignItems: "center" }}>
                <b>Email:</b>&nbsp;{pacienteHC.email || "—"}
                {pacienteHC.email && <CopyButton text={pacienteHC.email} label="email" />}
              </div>
              <div><b>Obra social:</b> {pacienteHC.obraSocial || "Particular"}</div>
              {pacienteHC.diagnostico && <div style={{ gridColumn: "span 2" }}><b>Diagnóstico:</b> {pacienteHC.diagnostico}</div>}
            </div>
            {(pacienteHC.etiquetas || []).length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                {(pacienteHC.etiquetas || []).map(eid => {
                  const et = getEtiquetaInfo(eid);
                  return et ? <EtiquetaBadge key={eid} etiqueta={et} /> : null;
                })}
              </div>
            )}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 15 }}>Evolución clínica</span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button onClick={() => { editar(data.pacientes.find(p => p.id === verHC)); setEditPacModal(true); }} style={{ ...btnSecondary, padding: "6px 12px", fontSize: 12, background: "#EEF2FF", color: "#4338CA", border: "1.5px solid #C7D2FE" }}>✏️ Editar paciente</button>
              <button onClick={() => setVentaModal(true)} style={{ ...btnSecondary, padding: "6px 12px", fontSize: 12, background: "#D1FAE5", color: "#065F46", border: "1.5px solid #A7F3D0" }}>🛒 Cargar venta</button>
              <button onClick={() => setInsumoModal(true)} style={{ ...btnSecondary, padding: "6px 12px", fontSize: 12, background: "#FEF3C7", color: "#92400E", border: "1.5px solid #FDE68A" }}>🛍️ Cargar insumo</button>
              <button onClick={() => setEvModal(true)} style={{ ...btnPrimary, padding: "6px 14px", fontSize: 13 }}>+ Entrada</button>
            </div>
          </div>
          {(() => {
            // Unify all activity for this patient
            const entradas = (pacienteHC.historia || []).map(e => ({ ...e, _tipo: "hc" }));
            const comprasPac = data.compras.filter(c => c.paciente_id === pacienteHC.id).map(c => ({
              id: c.id, fecha: c.fecha, _tipo: "compra",
              descripcion: `Insumos: ${(c.insumos||[]).map(i => i.nombre).join(", ")} · Total: $${(parseFloat(c.total)||0).toLocaleString("es-AR")}`,
              tipo: c.estado === "pagado" ? "✅ Insumo pagado" : "🛍️ Insumo pendiente"
            }));
            const recsPac = data.recordatorios.filter(r => r.paciente_id === pacienteHC.id).map(r => ({
              id: r.id, fecha: r.fecha, _tipo: "rec",
              descripcion: r.descripcion || r.titulo,
              tipo: `🔔 ${r.titulo}`
            }));
            const ventasPac = data.ventas.filter(v => v.paciente_id === pacienteHC.id).map(v => ({
              id: v.id, fecha: v.fecha, _tipo: "venta",
              descripcion: `${v.dispositivo || ""} ${v.marca || ""} ${v.modelo || ""} · $${(parseFloat(v.precio)||0).toLocaleString("es-AR")}`,
              tipo: `🛒 Venta: ${v.estado}`
            }));
            const todo = [...entradas, ...comprasPac, ...recsPac, ...ventasPac]
              .filter(e => e.fecha)
              .sort((a, b) => b.fecha.localeCompare(a.fecha));
            if (todo.length === 0) return <div style={{ textAlign: "center", color: "#aaa", padding: 20 }}>Sin entradas aún</div>;
            const colores = { hc: { bg: "#F0FDF4", border: "#BBF7D0", icon: "🩺" }, compra: { bg: "#FEF3C7", border: "#FDE68A", icon: "🛍️" }, rec: { bg: "#EDE9FE", border: "#C4B5FD", icon: "🔔" }, venta: { bg: "#E0F2FE", border: "#BAE6FD", icon: "🛒" } };
            const filtrado = todo.filter(ev => coincideBusqHC(ev, busqHCModal));
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", marginBottom: 4 }}><BuscadorHC value={busqHCModal} onChange={setBusqHCModal} total={todo.length} visibles={filtrado.length} /></div>
                {filtrado.length === 0 && <div style={{ textAlign: "center", color: "#aaa", padding: 20 }}>Ninguna entrada coincide con "{busqHCModal}"</div>}
                {filtrado.map(ev => {
                  const c = colores[ev._tipo] || colores.hc;
                  const esHC = ev._tipo === "hc";
                  if (esHC && editandoHC === ev.id) {
                    return (
                      <div key={ev._tipo + ev.id} style={{ background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 10, padding: "10px 14px" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 8 }}>
                          <Field label="Fecha"><input type="date" style={inputStyle} value={hcEditForm.fecha} onChange={e => setHcEditForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                          <Field label="Tipo"><input style={inputStyle} value={hcEditForm.tipo} onChange={e => setHcEditForm(f => ({ ...f, tipo: e.target.value }))} /></Field>
                        </div>
                        <Field label="Descripción"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} value={hcEditForm.descripcion} onChange={e => setHcEditForm(f => ({ ...f, descripcion: e.target.value }))} /></Field>
                        <Field label="Profesional">
                          <select style={selectStyle} value={hcEditForm.profesional} onChange={e => setHcEditForm(f => ({ ...f, profesional: e.target.value }))}>
                            <option value="">— Sin asignar —</option>
                            {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                          </select>
                        </Field>
                        <Field label="Adjuntos (PDF o fotos)">
                          <SelectorAdjuntosHC pacienteId={pacienteHC.id} adjuntos={hcEditForm.adjuntos} onChange={adjuntos => setHcEditForm(f => ({ ...f, adjuntos }))} onSubiendoChange={setSubiendoAdj} />
                        </Field>
                        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 6 }}>
                          <button onClick={cancelarEdicionHC} style={{ ...btnSecondary, fontSize: 12, padding: "5px 10px" }}>Cancelar</button>
                          <button disabled={subiendoAdj} onClick={async () => {
                            await db.actualizarEntradaHC(pacienteHC.id, { id: ev.id, fecha: hcEditForm.fecha, tipo: hcEditForm.tipo, descripcion: hcEditForm.descripcion, profesional: hcEditForm.profesional, adjuntos: hcEditForm.adjuntos || [] });
                            setEditandoHC(null);
                          }} style={{ ...btnPrimary, fontSize: 12, padding: "5px 10px" }}>{subiendoAdj ? "Subiendo..." : "Guardar"}</button>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={ev._tipo + ev.id} style={{ background: c.bg, border: `1px solid ${c.border}`, borderRadius: 10, padding: "10px 14px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{ev.tipo}</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 12, color: "#888" }}>{formatFecha(ev.fecha)}</span>
                          {esHC && (
                            <>
                              <button onClick={() => { setEditandoHC(ev.id); setHcEditForm({ fecha: ev.fecha || "", tipo: ev.tipo || "", descripcion: ev.descripcion || "", profesional: ev.profesional || "", adjuntos: ev.adjuntos || [], adjuntosOriginales: ev.adjuntos || [] }); }} title="Editar"
                                style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, padding: 0, color: "#555" }}>✎</button>
                              <button onClick={() => { if (window.confirm("¿Eliminar esta entrada de la historia clínica?")) db.eliminarEntradaHC(pacienteHC.id, ev.id); }} title="Eliminar"
                                style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, padding: 0, color: "#DC2626" }}>×</button>
                            </>
                          )}
                        </div>
                      </div>
                      <p style={{ margin: 0, fontSize: 14 }}>{ev.descripcion}</p>
                      {esHC && <AdjuntosHC adjuntos={ev.adjuntos} />}
                      {ev.profesional && <div style={{ fontSize: 12, color: "#888", marginTop: 4 }}>{ev.profesional}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })()}
          {/* Modal editar paciente desde HC */}
          {editPacModal && (
            <div style={{ marginTop: 16, background: "#EEF2FF", border: "1.5px solid #C7D2FE", borderRadius: 10, padding: 16 }}>
              <h4 style={{ margin: "0 0 12px", color: "#4338CA" }}>✏️ Editar datos del paciente</h4>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Nombre *"><input style={inputStyle} value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} /></Field>
                <Field label="Apellido *"><input style={inputStyle} value={form.apellido} onChange={e => setForm(f => ({ ...f, apellido: e.target.value }))} /></Field>
                <Field label="Teléfono"><input style={inputStyle} value={form.telefono} onChange={e => setForm(f => ({ ...f, telefono: e.target.value }))} /></Field>
                <Field label="Email"><input style={inputStyle} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></Field>
                <Field label="Obra social"><SelectObraSocial pacientes={data.pacientes} value={form.obraSocial} onChange={v => setForm(f => ({ ...f, obraSocial: v }))} /></Field>
                <Field label="Nro. afiliado"><input style={inputStyle} value={form.nroAfiliado} onChange={e => setForm(f => ({ ...f, nroAfiliado: e.target.value }))} /></Field>
                <Field label="Audífono actual"><input style={inputStyle} value={form.audifono || ""} onChange={e => setForm(f => ({ ...f, audifono: e.target.value }))} /></Field>
                <Field label="Fecha de nac."><input type="date" style={inputStyle} value={form.fechaNac} onChange={e => setForm(f => ({ ...f, fechaNac: e.target.value }))} /></Field>
              </div>
              <Field label="Derivado por">
                <DerivadoPorSelector value={form.derivadoPor || ""} onChange={v => setForm(f => ({ ...f, derivadoPor: v }))} />
              </Field>
              <Field label="Diagnóstico"><input style={inputStyle} value={form.diagnostico} onChange={e => setForm(f => ({ ...f, diagnostico: e.target.value }))} /></Field>
              <Field label="Antecedentes"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={form.antecedentes} onChange={e => setForm(f => ({ ...f, antecedentes: e.target.value }))} /></Field>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
                <button onClick={() => setEditPacModal(false)} style={btnSecondary}>Cancelar</button>
                <button onClick={guardarEditPac} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar cambios"}</button>
              </div>
            </div>
          )}

          {/* Modal venta desde HC */}
          {ventaModal && (
            <div style={{ marginTop: 16, background: "#ECFDF5", border: "1.5px solid #A7F3D0", borderRadius: 10, padding: 16 }}>
              <h4 style={{ margin: "0 0 12px", color: "#065F46" }}>🛒 Nueva venta / presupuesto</h4>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Fecha"><input type="date" style={inputStyle} value={ventaForm.fecha} onChange={e => setVentaForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                <Field label="Estado">
                  <select style={selectStyle} value={ventaForm.estado} onChange={e => setVentaForm(f => ({ ...f, estado: e.target.value }))}>
                    {PIPELINE_STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </Field>
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", margin: "8px 0 6px" }}>👂 Oído derecho</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Marca"><input style={inputStyle} value={ventaForm.marca_der} onChange={e => setVentaForm(f => ({ ...f, marca_der: e.target.value }))} /></Field>
                <Field label="Modelo"><input style={inputStyle} value={ventaForm.modelo_der} onChange={e => setVentaForm(f => ({ ...f, modelo_der: e.target.value }))} /></Field>
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", margin: "8px 0 6px" }}>👂 Oído izquierdo</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Marca"><input style={inputStyle} value={ventaForm.marca_izq} onChange={e => setVentaForm(f => ({ ...f, marca_izq: e.target.value }))} /></Field>
                <Field label="Modelo"><input style={inputStyle} value={ventaForm.modelo_izq} onChange={e => setVentaForm(f => ({ ...f, modelo_izq: e.target.value }))} /></Field>
              </div>
              <Field label="Precio total ($)"><input type="number" style={inputStyle} value={ventaForm.precio} onChange={e => setVentaForm(f => ({ ...f, precio: e.target.value }))} /></Field>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Cobertura OS ($)"><input type="number" style={inputStyle} value={ventaForm.obraSocialCubre} onChange={e => setVentaForm(f => ({ ...f, obraSocialCubre: e.target.value }))} /></Field>
                <Field label="Condición pago OS">
                  <select style={selectStyle} value={ventaForm.condicion_pago_os} onChange={e => setVentaForm(f => ({ ...f, condicion_pago_os: e.target.value }))}>
                    <option value="">— Seleccionar —</option>
                    {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
                  </select>
                </Field>
                <Field label="Saldo paciente ($)"><input type="number" style={inputStyle} value={ventaForm.saldoPaciente} onChange={e => setVentaForm(f => ({ ...f, saldoPaciente: e.target.value }))} /></Field>
                <Field label="Condición pago pac.">
                  <select style={selectStyle} value={ventaForm.condicion_pago_paciente} onChange={e => setVentaForm(f => ({ ...f, condicion_pago_paciente: e.target.value }))}>
                    <option value="">— Seleccionar —</option>
                    {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Observaciones"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={ventaForm.observaciones} onChange={e => setVentaForm(f => ({ ...f, observaciones: e.target.value }))} /></Field>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button onClick={() => setVentaModal(false)} style={btnSecondary}>Cancelar</button>
                <button onClick={guardarVentaHC} disabled={saving} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)" }}>{saving ? "Guardando..." : "🛒 Guardar venta"}</button>
              </div>
            </div>
          )}

          {evModal && (
            <div style={{ marginTop: 16, background: "#F8FAFC", borderRadius: 10, padding: 16 }}>
              <h4 style={{ margin: "0 0 12px" }}>Nueva entrada clínica</h4>
              <Field label="Fecha"><input type="date" style={inputStyle} value={evForm.fecha} onChange={e => setEvForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
              <Field label="Prácticas (puede seleccionar varias)">
                <SelectorPracticas
                  seleccionadas={Array.isArray(evForm.practicas) ? evForm.practicas : (evForm.tipo ? [evForm.tipo] : [])}
                  onChange={practicas => setEvForm(f => ({ ...f, practicas, tipo: practicas[0] || "" }))}
                />
              </Field>
              <Field label="Descripción *"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 70 }} value={evForm.descripcion} onChange={e => setEvForm(f => ({ ...f, descripcion: e.target.value }))} /></Field>
              <Field label="Profesional">
                <select style={selectStyle} value={evForm.profesional} onChange={e => setEvForm(f => ({ ...f, profesional: e.target.value }))}>
                  <option value="">— Sin asignar —</option>
                  {PROFESIONALES.map(p => <option key={p.key}>{p.key}</option>)}
                </select>
              </Field>
              <Field label="Adjuntos (PDF o fotos)">
                <SelectorAdjuntosHC pacienteId={verHC} adjuntos={evForm.adjuntos} onChange={adjuntos => setEvForm(f => ({ ...f, adjuntos }))} onSubiendoChange={setSubiendoAdj} />
              </Field>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button onClick={cancelarNuevaEvolucion} style={btnSecondary}>Cancelar</button>
                <button onClick={agregarEvento} disabled={saving || subiendoAdj} style={btnPrimary}>{saving ? "Guardando..." : subiendoAdj ? "Subiendo archivos..." : "Agregar"}</button>
              </div>
            </div>
          )}

          {insumoModal && (
            <div style={{ marginTop: 16, background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 10, padding: 16 }}>
              <h4 style={{ margin: "0 0 12px", color: "#92400E" }}>🛍️ Cargar insumo al paciente</h4>
              <Field label="Fecha"><input type="date" style={inputStyle} value={insumoForm.fecha} onChange={e => setInsumoForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
              {/* Agregar insumos */}
              <div style={{ background: "#fff", border: "1px solid #FDE68A", borderRadius: 8, padding: "10px 12px", marginBottom: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, alignItems: "end", marginBottom: 8 }}>
                  <Field label="Insumo">
                    <select style={selectStyle} value={insumoActual.nombre} onChange={e => setInsumoActual(i => ({ ...i, nombre: e.target.value, precio: precioInsumo(e.target.value, i.especial) }))}>
                      {INSUMOS_LISTA.map(ins => <option key={ins}>{ins}</option>)}
                    </select>
                  </Field>
                  <Field label="Cant."><input type="number" min="1" style={inputStyle} value={insumoActual.cantidad} onChange={e => setInsumoActual(i => ({ ...i, cantidad: parseInt(e.target.value)||1 }))} /></Field>
                  <Field label="Precio $"><input type="number" style={inputStyle} value={insumoActual.precio} onChange={e => setInsumoActual(i => ({ ...i, precio: e.target.value }))} /></Field>
                  <button type="button" onClick={agregarInsumoItem} style={{ ...btnPrimary, padding: "8px 12px", marginBottom: 14 }}>+</button>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#6B7280", marginBottom: 8, cursor: "pointer" }}>
                  <input type="checkbox" checked={!!insumoActual.especial} onChange={e => { const esp = e.target.checked; setInsumoActual(i => ({ ...i, especial: esp, precio: precioInsumo(i.nombre, esp) })); }} />
                  Precio especial (PAMI / Ministerio / Hospitales)
                </label>
                {insumoForm.insumos.length === 0
                  ? <div style={{ fontSize: 12, color: "#aaa", textAlign: "center" }}>Agregá insumos con +</div>
                  : insumoForm.insumos.map(i => (
                    <div key={i.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#FFFBEB", borderRadius: 6, padding: "5px 10px", marginBottom: 4, fontSize: 13 }}>
                      <span>{i.nombre} x{i.cantidad}{i.precio ? ` · $${parseFloat(i.precio).toLocaleString("es-AR")}` : ""}</span>
                      <button onClick={() => quitarInsumoItem(i.id)} style={{ background: "none", border: "none", color: "#DC2626", cursor: "pointer", fontSize: 16 }}>×</button>
                    </div>
                  ))
                }
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Field label="Total ($)"><input type="number" style={inputStyle} value={insumoForm.total} onChange={e => setInsumoForm(f => ({ ...f, total: e.target.value }))} /></Field>
                <Field label="Seña / pagado ($)"><input type="number" style={inputStyle} value={insumoForm.seña} onChange={e => setInsumoForm(f => ({ ...f, seña: e.target.value }))} /></Field>
              </div>
              {parseFloat(insumoForm.total) > 0 && (
                <div style={{ background: (parseFloat(insumoForm.total) - parseFloat(insumoForm.seña||0)) > 0 ? "#FEF3C7" : "#D1FAE5", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontWeight: 600, color: (parseFloat(insumoForm.total) - parseFloat(insumoForm.seña||0)) > 0 ? "#92400E" : "#065F46", marginBottom: 10 }}>
                  Saldo: ${((parseFloat(insumoForm.total)||0) - (parseFloat(insumoForm.seña)||0)).toLocaleString("es-AR")}
                </div>
              )}
              <Field label="Estado">
                <select style={selectStyle} value={insumoForm.estado} onChange={e => setInsumoForm(f => ({ ...f, estado: e.target.value }))}>
                  <option value="pendiente">Pendiente de pago</option>
                  <option value="pagado">Pagado</option>
                </select>
              </Field>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button onClick={() => setInsumoModal(false)} style={btnSecondary}>Cancelar</button>
                <button onClick={guardarInsumo} disabled={saving} style={{ ...btnPrimary, background: "linear-gradient(135deg,#92400E,#D97706)" }}>{saving ? "Guardando..." : "🛍️ Guardar insumo"}</button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

// ─── VENTAS CRM ───────────────────────────────────────────────────────────────
const COLORES_VENTA = {
  seleccion:        { bg: "#F3E8FF", color: "#6D28D9",  label: "Selección" },
  sin_presupuesto:  { bg: "#FEE2E2", color: "#991B1B",  label: "Sin presupuesto" },
  ausente:          { bg: "#F3F4F6", color: "#6B7280",  label: "Ausente" },
  presupuestado:    { bg: "#EDE9FE", color: "#4C1D95",  label: "Presupuestado" },
  aprobado:         { bg: "#DBEAFE", color: "#1E40AF",  label: "Aprobado" },
  señado:           { bg: "#FEF3C7", color: "#92400E",  label: "Señado" },
  subido_sios:      { bg: "#E0F2FE", color: "#075985",  label: "Subido a SIOS" },
  facturado_os:     { bg: "#ECFDF5", color: "#065F46",  label: "Facturado a OS" },
  pedido_acompañamiento: { bg: "#F3E8FF", color: "#6D28D9", label: "Pedido acomp." },
  atendido_fono:    { bg: "#D1FAE5", color: "#065F46",  label: "Atendido por Fono" },
  pedido_ba:        { bg: "#FFF7ED", color: "#C2410C",  label: "Pedido a Buenos Aires" },
  pedido_terceros:  { bg: "#EEF2FF", color: "#4338CA",  label: "Pedido por terceros" },
  no_por_ahora:     { bg: "#F3F4F6", color: "#57534E",  label: "No lo hará por el momento" },
  vendido:          { bg: "#D1FAE5", color: "#065F46",  label: "Vendido" },
  perdido:          { bg: "#FEE2E2", color: "#991B1B",  label: "Perdido" },
};

const PIPELINE_STAGES = [
  { key: "seleccion",       label: "Selección",      icon: "👂", desc: "Paciente vino a selección" },
  { key: "presupuestado",   label: "Presupuestado",   icon: "📋", desc: "Se entregó presupuesto" },
  { key: "aprobado",        label: "Aprobado",        icon: "✅", desc: "Presupuesto aprobado" },
  { key: "señado",          label: "Señado",          icon: "💰", desc: "Dejó seña" },
  { key: "subido_sios",     label: "SIOS",            icon: "📤", desc: "Subido a SIOS" },
  { key: "facturado_os",    label: "Facturado a OS",  icon: "🧾", desc: "Facturado a Obra Social" },
  { key: "pedido_ba",       label: "Pedido a Buenos Aires", icon: "📦", desc: "Audífono pedido a Buenos Aires" },
  { key: "pedido_terceros", label: "Pedido por terceros",  icon: "👥", desc: "Presupuesto derivado por un tercero, sin paciente propio" },
  { key: "no_por_ahora",    label: "No lo hará por el momento", icon: "⏸️", desc: "El paciente decidió no continuar por ahora, sin descartarlo" },
  { key: "vendido",         label: "Vendido",         icon: "🎉", desc: "Venta concretada" },
  { key: "perdido",         label: "Perdido",         icon: "💔", desc: "No se concretó" },
];

// Mensaje que se registra automáticamente en la Historia Clínica del paciente
// cada vez que se activa una etapa del pipeline de venta.
const HC_MSG_ESTADO = {
  seleccion:        "Pasó a selección de audífonos",
  sin_presupuesto:  "Fue a selección sin presupuesto",
  ausente:          "Estuvo ausente a la cita de selección",
  presupuestado:    "Se le entregó el presupuesto",
  aprobado:         "Aprobaron el presupuesto",
  señado:           "Dejó seña del presupuesto",
  subido_sios:      "El presupuesto fue subido a SIOS",
  facturado_os:     "El presupuesto fue facturado a la Obra Social",
  pedido_ba:        "Audífono pedido en Buenos Aires",
  no_por_ahora:     "Decidió no continuar con el proceso por el momento",
  vendido:          "Venta concretada",
  perdido:          "Se perdió la venta",
};

// Entrada de HC para un cambio de estado de venta (fecha = día del cambio)
function entradaHCEstadoVenta(estado) {
  const label = COLORES_VENTA[estado]?.label || estado;
  return {
    fecha: today(),
    tipo: `Estado de venta · ${label}`,
    descripcion: HC_MSG_ESTADO[estado] || `Pasó a "${label}"`,
  };
}

const CONDICIONES_PAGO = ["Contado", "Cuotas sin interés", "Cuotas con interés", "Transferencia", "Efectivo", "Cheque", "Financiación propia", "Cta. Cte. a 30 días", "Cta. Cte. a 90 días"];


// Sufijo para la tarjeta de venta en la HC: si el audífono vinculado ya llegó y está reservado, lo indica.
function sufijoStockVenta(v, stock) {
  if (v.estado === "vendido") return "";
  const ids = [v.stock_der_id, v.stock_izq_id].filter(Boolean).map(String);
  if (!ids.length) return "";
  const estados = (stock || []).filter(s => ids.includes(String(s.id))).map(s => s.estado);
  return estados.includes("reservado") ? " · 📦 Llegó (reservado)" : "";
}

function contarAudifonos(v) {
  // Si tiene ambos oídos cargados = 2 audífonos, si solo uno = 1
  const tieneDer = !!(v.marca_der || v.modelo_der);
  const tieneIzq = !!(v.marca_izq || v.modelo_izq);
  if (tieneDer && tieneIzq) return 2;
  if (tieneDer || tieneIzq) return 1;
  // Si tiene oido="bilateral" sin detallar = 2
  if (v.oido === "bilateral") return 2;
  return 1;
}

function useObjetivoMensual() {
  const [objetivo, setObjetivo] = useState(10);
  useEffect(() => {
    const saved = localStorage.getItem ? null : null; // no localStorage in artifacts
    // Use supabase to store objetivo
    cargarObjetivo();
  }, []);
  async function cargarObjetivo() {
    const { data } = await supabase.from("auditoria")
      .select("datos_nuevos").eq("tabla", "objetivo_ventas").order("created_at", { ascending: false }).limit(1);
    if (data && data[0]?.datos_nuevos?.objetivo) setObjetivo(data[0].datos_nuevos.objetivo);
  }
  async function guardarObjetivo(val) {
    setObjetivo(val);
    await supabase.from("auditoria").insert({
      usuario: window.__sonaraUsuario || "Sistema",
      accion: "CONFIG",
      tabla: "objetivo_ventas",
      descripcion: `Objetivo mensual actualizado a ${val} audífonos`,
      datos_nuevos: { objetivo: val }
    });
  }
  return { objetivo, guardarObjetivo };
}

function ObjetivoBar({ ventas, objetivo, editando = false }) {
  const hoy = new Date();
  const mes = hoy.getMonth() + 1;
  const anio = hoy.getFullYear();
  const vendidosMes = ventas
    .filter(v => v.estado === "vendido" && (v.fecha||"").startsWith(`${anio}-${String(mes).padStart(2,"0")}`))
    .reduce((sum, v) => sum + contarAudifonos(v), 0);
  const pct = Math.min(100, Math.round((vendidosMes / objetivo) * 100));
  const color = pct >= 100 ? "#065F46" : pct >= 60 ? "#1a6b6b" : pct >= 30 ? "#92400E" : "#991B1B";
  const bg = pct >= 100 ? "#D1FAE5" : pct >= 60 ? "#e0f4f4" : pct >= 30 ? "#FEF3C7" : "#FEE2E2";
  const MESES_N = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

  return (
    <div style={{ background: bg, border: `1.5px solid ${color}44`, borderRadius: 12, padding: "12px 16px", marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div>
          <span style={{ fontWeight: 800, fontSize: 15, color }}>🎯 Objetivo {MESES_N[mes-1]}</span>
          <span style={{ fontSize: 13, color, marginLeft: 8 }}>{vendidosMes} / {objetivo} audífonos</span>
        </div>
        <span style={{ fontSize: 20, fontWeight: 800, color }}>{pct}%</span>
      </div>
      <div style={{ background: "rgba(255,255,255,0.6)", borderRadius: 20, height: 12, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${pct}%`, background: color, borderRadius: 20, transition: "width 0.5s" }} />
      </div>
      {pct >= 100 && <div style={{ fontSize: 12, color, fontWeight: 700, marginTop: 6 }}>🎉 ¡Objetivo alcanzado este mes!</div>}
      {pct < 100 && <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>Faltan {objetivo - vendidosMes} audífonos para el objetivo</div>}
    </div>
  );
}
function Ventas({ data, db, usuario, ventaAAbrir, onVentaAbierta }) {
  const [filtroEstado, setFiltroEstado] = useState("");
  const [filtroMes, setFiltroMes] = useState(() => {
    const h = new Date();
    return `${h.getFullYear()}-${String(h.getMonth()+1).padStart(2,"0")}`;
  });
  const [busqueda, setBusqueda] = useState("");
  const [modal, setModal] = useState(null);
  const [verDetalle, setVerDetalle] = useState(null);
  const [saving, setSaving] = useState(false);
  const [editandoObjetivo, setEditandoObjetivo] = useState(false);
  const [nuevoObjetivo, setNuevoObjetivo] = useState(10);
  const { objetivo, guardarObjetivo } = useObjetivoMensual();

  const FORM_VACIO = {
    paciente_id: "", derivado_por: "", fecha: today(), dispositivo: "Audífono",
    marca_der: "", modelo_der: "", marca_izq: "", modelo_izq: "",
    stock_der_id: "", stock_izq_id: "",
    oido: "bilateral", precio: "", obraSocialCubre: "", condicion_pago_os: "",
    saldoPaciente: "", condicion_pago_paciente: "", estado: "seleccion",
    observaciones: "", seguimiento: [], pagos: []
  };
  const [form, setForm] = useState(FORM_VACIO);
  const [segForm, setSegForm] = useState({ fecha: today(), tipo: "Llamada", descripcion: "", responsable: usuario?.nombre || "" });
  const [segEditId, setSegEditId] = useState(null);
  const [pagoForm, setPagoForm] = useState({ fecha: today(), monto: "", descripcion: "" });
  const [pagoEditId, setPagoEditId] = useState(null);

  const pacNombre = id => { const p = data.pacientes.find(p => p.id === id); return p ? `${p.apellido}, ${p.nombre}` : "—"; };

  // Nombre para mostrar: paciente, o derivado/obra social si es un presupuesto sin paciente
  const nombreRegistro = v => v.paciente_id ? pacNombre(v.paciente_id) : (v.obra_social_directa || v.derivado_por || (v.observaciones||"").split(" · ")[0] || "Sin paciente");

  // Stats del mes (todos los presupuestos, con o sin paciente)
  const ventasMes = data.ventas.filter(v => !filtroMes || (v.fecha || "").startsWith(filtroMes));

  const ventas = data.ventas.filter(v => {
    const matchEstado = !filtroEstado || v.estado === filtroEstado;
    const matchMes = !filtroMes || (v.fecha || "").startsWith(filtroMes);
    const matchBusq = !busqueda || normalizar([
      nombreRegistro(v), v.marca_der, v.modelo_der, v.marca_izq, v.modelo_izq,
      v.observaciones, v.derivado_por, v.obra_social_directa
    ].filter(Boolean).join(" ")).includes(normalizar(busqueda));
    return matchEstado && matchMes && matchBusq;
  }).sort((a,b) => b.fecha.localeCompare(a.fecha));

  const ventaActual = verDetalle ? data.ventas.find(v => v.id === verDetalle) : null;

  // Abrir un presupuesto puntual cuando se llega desde la ficha del paciente
  useEffect(() => {
    if (!ventaAAbrir) return;
    if (data.ventas.find(v => v.id === ventaAAbrir)) {
      setFiltroMes(""); setFiltroEstado(""); setBusqueda("");
      setVerDetalle(ventaAAbrir);
    }
    if (onVentaAbierta) onVentaAbierta();
  }, [ventaAAbrir]);

  function saldoReal(v) {
    const pagos = Array.isArray(v.pagos) ? v.pagos : [];
    return (parseFloat(v.precio)||0) - pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
  }

  async function guardar() {
    const esTerceros = form.estado === "pedido_terceros";
    if (esTerceros && !form.derivado_por) return alert("Seleccioná quién deriva este presupuesto.");
    if (!esTerceros && !form.paciente_id) return alert("Seleccioná un paciente.");
    setSaving(true);
    try {
      const esNueva = modal === "nuevo";
      const ventaAnterior = !esNueva && data.ventas.find(v => v.id === modal);
      const pasaAVendido = form.estado === "vendido" && ventaAnterior?.estado !== "vendido";
      const ventaId = esNueva ? null : modal;
      const payload = esTerceros ? { ...form, paciente_id: null, stock_der_id: "", stock_izq_id: "" } : { ...form };
      if (esNueva) await db.agregarVenta({ ...payload, seguimiento: [], pagos: [] });
      else await db.actualizarVenta({ ...payload, id: modal });
      // Vincular items de stock al paciente cuando se vende
      if (form.estado === "vendido" || form.estado === "facturado_os") {
        if (form.stock_der_id) await supabase.from("stock").update({ estado: "vendido", paciente_id: form.paciente_id }).eq("id", form.stock_der_id);
        if (form.stock_izq_id) await supabase.from("stock").update({ estado: "vendido", paciente_id: form.paciente_id }).eq("id", form.stock_izq_id);
      }
      // Al pasar a vendido (también desde el modal): volcar audífono a la ficha → programa la posventa
      if (pasaAVendido && !esTerceros) await volcarAudifonoAFicha(payload);
      setModal(null);
    } finally { setSaving(false); }
  }

  async function agregarSeguimiento(ventaId) {
    if (!segForm.descripcion) return alert("Escribí una descripción.");
    const v = data.ventas.find(x => x.id === ventaId);
    if (!v) return;
    const listaActual = Array.isArray(v.seguimiento) ? v.seguimiento : [];
    let nuevaSeg;
    if (segEditId) {
      nuevaSeg = listaActual.map(s => s.id === segEditId ? { ...s, ...segForm, id: segEditId } : s);
    } else {
      nuevaSeg = [...listaActual, { ...segForm, id: uid(), fecha: segForm.fecha }];
    }
    await db.actualizarVenta({ ...v, seguimiento: nuevaSeg });
    if (v.paciente_id && !segEditId) {
      await db.agregarEntradaHC(v.paciente_id, {
        fecha: segForm.fecha || today(),
        tipo: `Seguimiento de venta · ${segForm.tipo || "Seguimiento"}`,
        descripcion: segForm.descripcion,
        profesional: segForm.responsable || usuario?.nombre || "",
      });
    }
    setSegForm({ fecha: today(), tipo: "Llamada", descripcion: "", responsable: usuario?.nombre || "" });
    setSegEditId(null);
  }

  function editarSeguimiento(s) {
    setSegForm({ fecha: s.fecha || today(), tipo: s.tipo || "Llamada", descripcion: s.descripcion || "", responsable: s.responsable || usuario?.nombre || "" });
    setSegEditId(s.id);
  }

  function cancelarEdicionSeguimiento() {
    setSegForm({ fecha: today(), tipo: "Llamada", descripcion: "", responsable: usuario?.nombre || "" });
    setSegEditId(null);
  }

  async function agregarPago(ventaId) {
    if (!pagoForm.monto || parseFloat(pagoForm.monto) <= 0) return alert("Ingresá un monto válido.");
    const v = data.ventas.find(x => x.id === ventaId);
    if (!v) return;
    const listaPagos = Array.isArray(v.pagos) ? v.pagos : [];
    const nuevosPagos = pagoEditId
      ? listaPagos.map(p => p.id === pagoEditId ? { ...p, ...pagoForm, id: pagoEditId } : p)
      : [...listaPagos, { ...pagoForm, id: uid() }];
    const totalPagado = nuevosPagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
    const saldo = (parseFloat(v.precio)||0) - totalPagado;
    const eraEdicion = !!pagoEditId;
    await db.actualizarVenta({ ...v, pagos: nuevosPagos });
    setPagoForm({ fecha: today(), monto: "", descripcion: "" });
    setPagoEditId(null);
    if (saldo <= 0 && !eraEdicion) alert("✅ ¡Venta saldada completamente!");
  }

  function editarPago(p) {
    setPagoForm({ fecha: p.fecha || today(), monto: p.monto ?? "", descripcion: p.descripcion || "" });
    setPagoEditId(p.id);
  }

  function cancelarEdicionPago() {
    setPagoForm({ fecha: today(), monto: "", descripcion: "" });
    setPagoEditId(null);
  }

  async function eliminarPago(ventaId, pagoId) {
    if (!window.confirm("¿Eliminar este pago?")) return;
    const v = data.ventas.find(x => x.id === ventaId);
    if (!v) return;
    await db.actualizarVenta({ ...v, pagos: (Array.isArray(v.pagos) ? v.pagos : []).filter(p => p.id !== pagoId) });
    if (pagoEditId === pagoId) cancelarEdicionPago();
  }

  // Al vender, volcar el audífono (marca/modelo, N° de serie, fecha de retiro) a la ficha del paciente.
  // Al setear la fecha de retiro, actualizarPaciente programa también el seguimiento posventa.
  async function volcarAudifonoAFicha(v) {
    if (!v?.paciente_id || !(v.marca_der || v.modelo_der || v.marca_izq || v.modelo_izq)) return;
    const pac = data.pacientes.find(p => p.id === v.paciente_id);
    if (pac) {
      const anioVenta = (v.fecha || today()).split("-")[0];
      const audifonoDer = [v.marca_der, v.modelo_der].filter(Boolean).join(" ").trim();
      const audifonoIzq = [v.marca_izq, v.modelo_izq].filter(Boolean).join(" ").trim();
      await db.actualizarPaciente({
        ...pac,
        audifono_der: audifonoDer || pac.audifono_der || "",
        audifono_der_anio: audifonoDer ? anioVenta : (pac.audifono_der_anio || ""),
        audifono_izq: audifonoIzq || pac.audifono_izq || "",
        audifono_izq_anio: audifonoIzq ? anioVenta : (pac.audifono_izq_anio || ""),
        // Si se reemplaza el audífono, N° de serie (del stock vinculado) y fecha de retiro se actualizan con él
        audifono_der_serie: audifonoDer ? ((data.stock || []).find(x => x.id === v.stock_der_id)?.numero_serie || "") : (pac.audifono_der_serie || ""),
        audifono_der_fecha: audifonoDer ? hoyLocal() : (pac.audifono_der_fecha || ""),
        audifono_izq_serie: audifonoIzq ? ((data.stock || []).find(x => x.id === v.stock_izq_id)?.numero_serie || "") : (pac.audifono_izq_serie || ""),
        audifono_izq_fecha: audifonoIzq ? hoyLocal() : (pac.audifono_izq_fecha || ""),
      });
    }
  }

  async function cambiarEstado(ventaId, nuevoEstado) {
    const v = data.ventas.find(x => x.id === ventaId);
    if (!v) return;
    // Un solo estado a la vez: tocar el estado actual no hace nada
    if (v.estado === nuevoEstado) return;
    // actualizarVenta registra el cambio como nueva evolución en la Historia Clínica
    await db.actualizarVenta({ ...v, estado: nuevoEstado, estados: [nuevoEstado] });

    // Al vender, volcar el audífono (marca/modelo) a la ficha del paciente
    if (nuevoEstado === "vendido") await volcarAudifonoAFicha(v);

    // Si se aprueba (o se marca directamente "Pedido a Buenos Aires") y no tiene stock vinculado, ofrecer pedirlo a BS AS
    if (["aprobado","señado","facturado_os","pedido_ba"].includes(nuevoEstado) && !v.stock_der_id && !v.stock_izq_id && (v.marca_der || v.marca_izq)) {
      const desc = [v.marca_der && v.modelo_der ? `${v.marca_der} ${v.modelo_der} (oído der.)` : null,
                    v.marca_izq && v.modelo_izq ? `${v.marca_izq} ${v.modelo_izq} (oído izq.)` : null]
                   .filter(Boolean).join(" + ");
      const esPedidoDirecto = nuevoEstado === "pedido_ba";
      if (desc && (esPedidoDirecto || window.confirm(`Este presupuesto se aprobó y no tiene audífono vinculado en stock.\n\n${desc}\n\n¿Agregar a "Pedido a Buenos Aires" en Stock?`))) {
        const pac = data.pacientes.find(p => p.id === v.paciente_id);
        const nombrePac = pac ? `${pac.apellido}, ${pac.nombre}` : (v.obra_social_directa || (v.observaciones||"").split(" · ")[0] || "");
        if (v.marca_der && v.modelo_der) {
          await supabase.from("stock").insert({
            marca: v.marca_der, modelo: v.modelo_der, oido: v.marca_izq && v.modelo_izq ? "derecho" : "bilateral",
            estado: "pedido_ba", paciente_id: v.paciente_id, fecha_ingreso: today(),
            notas: `Pedido por venta ${esPedidoDirecto ? "marcada como pedido a Buenos Aires" : "aprobada"} · ${nombrePac}`, creado_por: window.__sonaraUsuario || "",
          });
        }
        if (v.marca_izq && v.modelo_izq) {
          await supabase.from("stock").insert({
            marca: v.marca_izq, modelo: v.modelo_izq, oido: "izquierdo",
            estado: "pedido_ba", paciente_id: v.paciente_id, fecha_ingreso: today(),
            notas: `Pedido por venta ${esPedidoDirecto ? "marcada como pedido a Buenos Aires" : "aprobada"} · ${nombrePac}`, creado_por: window.__sonaraUsuario || "",
          });
        }
      }
    }
  }

  const TIPOS_SEG = ["Llamada", "Email", "WhatsApp", "Visita", "Nota interna", "Reunión"];
  const MESES_SEL = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(); d.setMonth(d.getMonth() - i);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
  });

  // Stats del mes
  const statsSeleccion = {
    total: ventasMes.filter(v => ["seleccion","sin_presupuesto","ausente","presupuestado","aprobado","señado","subido_sios","vendido","perdido"].includes(v.estado)).length,
    conPresupuesto: ventasMes.filter(v => ["presupuestado","aprobado","señado","subido_sios","vendido"].includes(v.estado)).length,
    sinPresupuesto: ventasMes.filter(v => v.estado === "sin_presupuesto").length,
    ausentes: ventasMes.filter(v => v.estado === "ausente").length,
    vendidos: ventasMes.filter(v => v.estado === "vendido").reduce((sum,v) => sum + contarAudifonos(v), 0),
    perdidos: ventasMes.filter(v => v.estado === "perdido").length,
  };

  return (
    <div>
    <div style={{ display: "flex", gap: 16, minHeight: 500 }}>
      {/* ── Panel izquierdo ── */}
      <div style={{ width: verDetalle ? 360 : "100%", flexShrink: 0, display: "flex", flexDirection: "column", gap: 10 }}>

        {/* Objetivo mensual */}
        <div style={{ position: "relative" }}>
          <ObjetivoBar ventas={data.ventas} objetivo={objetivo} />
          <div style={{ position: "absolute", top: 12, right: 12, display: "flex", gap: 6, alignItems: "center" }}>
            {editandoObjetivo ? (
              <>
                <input type="number" min="1" max="100" value={nuevoObjetivo} onChange={e => setNuevoObjetivo(parseInt(e.target.value)||10)}
                  style={{ ...inputStyle, width: 60, padding: "4px 8px", fontSize: 13 }} />
                <button onClick={async () => { await guardarObjetivo(nuevoObjetivo); setEditandoObjetivo(false); }} style={{ ...btnPrimary, padding: "4px 10px", fontSize: 12 }}>✓</button>
                <button onClick={() => setEditandoObjetivo(false)} style={{ ...btnSecondary, padding: "4px 8px", fontSize: 12 }}>✕</button>
              </>
            ) : (
              <button onClick={() => { setNuevoObjetivo(objetivo); setEditandoObjetivo(true); }}
                style={{ background: "rgba(255,255,255,0.8)", border: "none", borderRadius: 6, padding: "3px 8px", fontSize: 11, cursor: "pointer", color: "#555" }}>✎ Cambiar objetivo</button>
            )}
          </div>
        </div>

        {/* Stats selección del mes */}
        <div style={{ background: "#F8FAFC", borderRadius: 12, padding: "12px 14px", marginBottom: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#555", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
            📊 Selecciones del mes
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
            {[
              ["Total selecciones", statsSeleccion.total, "#1a6b6b", "#e0f4f4"],
              ["Con presupuesto", statsSeleccion.conPresupuesto, "#1E40AF", "#DBEAFE"],
              ["Sin presupuesto", statsSeleccion.sinPresupuesto, "#991B1B", "#FEE2E2"],
              ["Ausentes", statsSeleccion.ausentes, "#6B7280", "#F3F4F6"],
              ["Vendidos", statsSeleccion.vendidos, "#065F46", "#D1FAE5"],
              ["Perdidos", statsSeleccion.perdidos, "#991B1B", "#FEE2E2"],
            ].map(([label, val, color, bg]) => (
              <div key={label} style={{ background: bg, borderRadius: 8, padding: "8px 10px", textAlign: "center" }}>
                <div style={{ fontSize: 22, fontWeight: 800, color }}>{val}</div>
                <div style={{ fontSize: 10, color, fontWeight: 600, lineHeight: 1.2 }}>{label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Pipeline rápido */}
        <div style={{ display: "flex", gap: 4, overflowX: "auto", paddingBottom: 4 }}>
          <button onClick={() => setFiltroEstado("")} style={{ background: !filtroEstado ? "#1a6b6b" : "#F3F4F6", color: !filtroEstado ? "#fff" : "#555", border: "none", borderRadius: 20, padding: "4px 12px", fontSize: 11, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>
            Todos ({ventasMes.length})
          </button>
          {PIPELINE_STAGES.map(s => {
            const n = ventasMes.filter(v => v.estado === s.key).length;
            if (n === 0 && filtroEstado !== s.key) return null;
            const cv = COLORES_VENTA[s.key];
            return (
              <button key={s.key} onClick={() => setFiltroEstado(filtroEstado === s.key ? "" : s.key)}
                style={{ background: filtroEstado === s.key ? cv.color : cv.bg, color: filtroEstado === s.key ? "#fff" : cv.color, border: `1.5px solid ${cv.color}55`, borderRadius: 20, padding: "4px 12px", fontSize: 11, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>
                {s.icon} {s.label} ({n})
              </button>
            );
          })}
        </div>

        {/* Buscador + filtro mes + nuevo */}
        <div style={{ display: "flex", gap: 8 }}>
          <input style={{ ...inputStyle, flex: 1 }} placeholder="🔍 Buscar paciente..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />
          <select style={{ ...selectStyle, maxWidth: 140 }} value={filtroMes} onChange={e => setFiltroMes(e.target.value)}>
            <option value="">Todos los meses</option>
            {MESES_SEL.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <button onClick={() => { setForm(FORM_VACIO); setModal("nuevo"); }} style={btnPrimary}>+ Nuevo</button>
        </div>

        {/* Lista */}
        <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
          {ventas.length === 0
            ? <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}><div style={{ fontSize: 32 }}>🛒</div><div>No hay registros</div></div>
            : ventas.map(v => {
              const cv = COLORES_VENTA[v.estado] || { bg: "#F3F4F6", color: "#374151", label: v.estado };
              const stage = PIPELINE_STAGES.find(s => s.key === v.estado);
              const saldo = saldoReal(v);
              const pagos = Array.isArray(v.pagos) ? v.pagos : [];
              const segs = Array.isArray(v.seguimiento) ? v.seguimiento : [];
              const saldado = saldo <= 0 && parseFloat(v.precio) > 0;
              const activo = verDetalle === v.id;
              // Solo necesitan seguimiento activo los que están en Selección o Presupuestado; el resto se "apagan" en gris
              const requiereSeguimiento = v.estado === "seleccion" || v.estado === "presupuestado";
              const cvMostrado = requiereSeguimiento ? cv : { bg: "#F3F4F6", color: "#9CA3AF", label: cv.label };
              return (
                <div key={v.id} onClick={() => { setVerDetalle(activo ? null : v.id); cancelarEdicionSeguimiento(); cancelarEdicionPago(); }}
                  style={{ background: "#fff", border: `2px solid ${activo ? "#1a6b6b" : (requiereSeguimiento ? cv.color + "33" : "#E5E7EB")}`, borderRadius: 10, padding: "10px 14px", cursor: "pointer", opacity: requiereSeguimiento ? 1 : 0.6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 2, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 700, fontSize: 13, color: requiereSeguimiento ? "#111" : "#6B7280" }}>{!v.paciente_id && "👥 "}{nombreRegistro(v)}</span>
                        <span style={{ background: cvMostrado.bg, color: cvMostrado.color, borderRadius: 20, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}>{stage?.icon} {cvMostrado.label}</span>
                        {saldado && <span style={{ background: "#D1FAE5", color: "#065F46", borderRadius: 20, padding: "1px 6px", fontSize: 10, fontWeight: 700 }}>✅ Saldado</span>}
                        {!saldado && saldo > 0 && parseFloat(v.precio) > 0 && <span style={{ background: "#FEF3C7", color: "#92400E", borderRadius: 20, padding: "1px 6px", fontSize: 10, fontWeight: 700 }}>💰 ${saldo.toLocaleString("es-AR")}</span>}
                      </div>
                      <div style={{ fontSize: 11, color: "#888", display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {[v.marca_der, v.modelo_der].filter(Boolean).length > 0 && <span>👂D: {[v.marca_der,v.modelo_der].filter(Boolean).join(" ")}</span>}
                        {[v.marca_izq, v.modelo_izq].filter(Boolean).length > 0 && <span>👂I: {[v.marca_izq,v.modelo_izq].filter(Boolean).join(" ")}</span>}
                        <span>{formatFecha(v.fecha)}</span>
                        {parseFloat(v.precio) > 0 && <span style={{ color: "#166534", fontWeight: 600 }}>${parseFloat(v.precio).toLocaleString("es-AR")}</span>}
                      </div>
                      {(segs.length > 0 || pagos.length > 0) && (
                        <div style={{ fontSize: 10, color: "#aaa", marginTop: 2 }}>
                          {segs.length > 0 && `${segs.length} seg.`}{segs.length > 0 && pagos.length > 0 && " · "}{pagos.length > 0 && `${pagos.length} pagos`}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          }
        </div>
      </div>

      {/* ── Panel derecho detalle ── */}
      {verDetalle && ventaActual && (
        <div style={{ flex: 1, overflowY: "auto", background: "#fff", border: "1.5px solid #E5E7EB", borderRadius: 14, padding: 18 }}>
          {/* Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>{!ventaActual.paciente_id && "👥 "}{nombreRegistro(ventaActual)}</div>
              <div style={{ fontSize: 12, color: "#888" }}>{formatFecha(ventaActual.fecha)}</div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => { setForm({ ...FORM_VACIO, ...ventaActual, obraSocialCubre: ventaActual.obra_social_cubre || ventaActual.obraSocialCubre || "", saldoPaciente: ventaActual.saldo_paciente || ventaActual.saldoPaciente || "" }); setModal(ventaActual.id); }} style={{ ...btnSecondary, fontSize: 12, padding: "5px 10px" }}>✎ Editar</button>
              <button onClick={() => { if(window.confirm("¿Eliminar?")) { db.eliminarVenta(ventaActual.id); setVerDetalle(null); } }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 8, padding: "5px 8px", fontSize: 12, cursor: "pointer" }}>✕</button>
              <button onClick={() => { setVerDetalle(null); cancelarEdicionSeguimiento(); cancelarEdicionPago(); }} style={{ ...btnSecondary, fontSize: 16, padding: "5px 10px" }}>×</button>
            </div>
          </div>

          {/* Pipeline stages */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#555", marginBottom: 8, textTransform: "uppercase" }}>Estado del pipeline</div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {PIPELINE_STAGES.map(s => {
                const cv = COLORES_VENTA[s.key];
                const actual = ventaActual.estado === s.key;
                return (
                  <button key={s.key} onClick={() => cambiarEstado(ventaActual.id, s.key)}
                    style={{ background: actual ? cv.color : cv.bg, color: actual ? "#fff" : cv.color, border: `1.5px solid ${cv.color}`, borderRadius: 20, padding: "4px 10px", fontSize: 11, fontWeight: actual ? 800 : 600, cursor: "pointer" }}>
                    {s.icon} {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Info */}
          {(ventaActual.marca_der || ventaActual.marca_izq || ventaActual.observaciones) && (
            <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "8px 12px", marginBottom: 12, fontSize: 13 }}>
              {ventaActual.marca_der && <div>👂 Der: {[ventaActual.marca_der,ventaActual.modelo_der].filter(Boolean).join(" ")}</div>}
              {ventaActual.marca_izq && <div>👂 Izq: {[ventaActual.marca_izq,ventaActual.modelo_izq].filter(Boolean).join(" ")}</div>}
              {ventaActual.condicion_pago_os && <div style={{ color: "#1E40AF", marginTop: 4 }}>OS: ${parseFloat(ventaActual.obra_social_cubre||0).toLocaleString("es-AR")} · {ventaActual.condicion_pago_os}</div>}
              {ventaActual.condicion_pago_paciente && <div style={{ color: "#92400E" }}>Pac: ${parseFloat(ventaActual.saldo_paciente||0).toLocaleString("es-AR")} · {ventaActual.condicion_pago_paciente}</div>}
              {ventaActual.observaciones && <div style={{ color: "#555", marginTop: 4, paddingTop: 4, borderTop: (ventaActual.marca_der || ventaActual.marca_izq || ventaActual.condicion_pago_os || ventaActual.condicion_pago_paciente) ? "1px dashed #E5E7EB" : "none", whiteSpace: "pre-wrap" }}>📝 {ventaActual.observaciones}</div>}
            </div>
          )}

          {/* Cobranza */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>💰 Cobranza</span>
              {ventaActual.precio && <span style={{ color: saldoReal(ventaActual) <= 0 ? "#065F46" : "#92400E", fontWeight: 700 }}>
                {saldoReal(ventaActual) <= 0 ? "✅ Saldado" : `Saldo: $${Math.max(0,saldoReal(ventaActual)).toLocaleString("es-AR")}`}
              </span>}
            </div>
            {(ventaActual.pagos||[]).map(p => (
              <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, background: pagoEditId === p.id ? "#EEF2FF" : "#F0FDF4", border: pagoEditId === p.id ? "1px solid #4338CA" : "1px solid #BBF7D0", borderRadius: 6, padding: "4px 10px", marginBottom: 3, fontSize: 12 }}>
                <span style={{ color: "#888" }}>{formatFecha(p.fecha)}</span>
                <span style={{ fontWeight: 700, color: "#065F46" }}>+${parseFloat(p.monto).toLocaleString("es-AR")}</span>
                <span style={{ color: "#555", flex: 1, textAlign: "right" }}>{p.descripcion||"Pago"}</span>
                <button onClick={() => editarPago(p)} title="Editar" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, color: "#4338CA", padding: 0 }}>✎</button>
                <button onClick={() => eliminarPago(ventaActual.id, p.id)} title="Eliminar" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, color: "#DC2626", padding: 0 }}>✕</button>
              </div>
            ))}
            {(saldoReal(ventaActual) > 0 || pagoEditId) && (
              <div style={{ background: pagoEditId ? "#EEF2FF" : "#ECFDF5", border: pagoEditId ? "1px solid #C7D2FE" : "1px solid #A7F3D0", borderRadius: 8, padding: "8px 10px", marginTop: 6 }}>
                {pagoEditId && <div style={{ fontSize: 11, color: "#4338CA", fontWeight: 700, marginBottom: 4 }}>Editando pago</div>}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 2fr auto", gap: 6, alignItems: "end" }}>
                  <Field label="Fecha"><input type="date" style={inputStyle} value={pagoForm.fecha} onChange={e => setPagoForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                  <Field label="Monto $"><input type="number" style={inputStyle} value={pagoForm.monto} onChange={e => setPagoForm(f => ({ ...f, monto: e.target.value }))} /></Field>
                  <Field label="Descripción"><input style={inputStyle} value={pagoForm.descripcion} onChange={e => setPagoForm(f => ({ ...f, descripcion: e.target.value }))} placeholder="Ej: Seña, Cuota 1..." /></Field>
                  <div style={{ display: "flex", gap: 4, marginBottom: 14 }}>
                    {pagoEditId && <button onClick={cancelarEdicionPago} title="Cancelar" style={{ ...btnPrimary, background: "#9CA3AF", padding: "8px 10px" }}>✕</button>}
                    <button onClick={() => agregarPago(ventaActual.id)} title={pagoEditId ? "Guardar cambios" : "Agregar pago"} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)", padding: "8px 10px" }}>✓</button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Seguimiento */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", marginBottom: 8 }}>📋 Seguimiento</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 10, maxHeight: 200, overflowY: "auto" }}>
              {[...(ventaActual.seguimiento||[])].reverse().map(s => (
                <div key={s.id} style={{ background: segEditId === s.id ? "#EEF2FF" : "#F8FAFC", border: segEditId === s.id ? "1px solid #4338CA" : "1px solid #E5E7EB", borderRadius: 7, padding: "6px 10px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 2, gap: 6 }}>
                    <span style={{ background: "#EEF2FF", color: "#4338CA", borderRadius: 10, padding: "1px 7px", fontSize: 10, fontWeight: 700 }}>{s.tipo}</span>
                    <span style={{ fontSize: 10, color: "#aaa", flex: 1, textAlign: "right" }}>{formatFecha(s.fecha)}{s.responsable ? ` · ${s.responsable}` : ""}</span>
                    <button onClick={() => editarSeguimiento(s)} title="Editar" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, color: "#4338CA", padding: 0 }}>✎</button>
                  </div>
                  <div style={{ fontSize: 12, color: "#374151" }}>{s.descripcion}</div>
                </div>
              ))}
              {(!ventaActual.seguimiento || ventaActual.seguimiento.length === 0) && (
                <div style={{ fontSize: 12, color: "#aaa", textAlign: "center", padding: 8 }}>Sin entradas</div>
              )}
            </div>
            <div style={{ background: "#F0F4FF", border: "1px solid #C7D2FE", borderRadius: 8, padding: "10px 12px" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                <Field label="Fecha"><input type="date" style={inputStyle} value={segForm.fecha} onChange={e => setSegForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                <Field label="Tipo">
                  <select style={selectStyle} value={segForm.tipo} onChange={e => setSegForm(f => ({ ...f, tipo: e.target.value }))}>
                    {TIPOS_SEG.map(t => <option key={t}>{t}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Nota">
                <textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={segForm.descripcion} onChange={e => setSegForm(f => ({ ...f, descripcion: e.target.value }))} />
              </Field>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "#888" }}>{segEditId ? "Editando entrada" : `Por: ${usuario?.nombre || "—"}`}</span>
                <div style={{ display: "flex", gap: 6 }}>
                  {segEditId && (
                    <button onClick={cancelarEdicionSeguimiento} style={{ ...btnPrimary, background: "#9CA3AF", padding: "6px 14px", fontSize: 12 }}>Cancelar</button>
                  )}
                  <button onClick={() => agregarSeguimiento(ventaActual.id)} style={{ ...btnPrimary, padding: "6px 14px", fontSize: 12 }}>{segEditId ? "Guardar cambios" : "Agregar"}</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>

      {/* Modal ventas con paciente */}
      {modal && (
        <Modal title={modal === "nuevo" ? "Nueva selección / venta" : "Editar"} onClose={() => setModal(null)}>
          <Field label="Estado">
            <select style={selectStyle} value={form.estado} onChange={e => setForm(f => ({ ...f, estado: e.target.value }))}>
              {PIPELINE_STAGES.map(s => <option key={s.key} value={s.key}>{s.icon} {s.label}</option>)}
            </select>
          </Field>
          {form.estado === "pedido_terceros" ? (
            <Field label="Derivado por *">
              <DerivadoPorSelector value={form.derivado_por||""} onChange={v => setForm(f => ({ ...f, derivado_por: v }))} />
            </Field>
          ) : (
            <Field label="Paciente *">
              <SelectorPaciente pacientes={data.pacientes} value={form.paciente_id} onChange={id => setForm(f => ({ ...f, paciente_id: id }))} />
            </Field>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Fecha"><input type="date" style={inputStyle} value={form.fecha} onChange={e => setForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
          </div>
          <div style={{ height: 1, background: "#F0F0F0", margin: "10px 0 12px" }} />
          <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", marginBottom: 8 }}>👂 Oído derecho</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
            <Field label="Marca"><input style={inputStyle} value={form.marca_der||""} onChange={e => setForm(f => ({ ...f, marca_der: e.target.value }))} /></Field>
            <Field label="Modelo"><input style={inputStyle} value={form.modelo_der||""} onChange={e => setForm(f => ({ ...f, modelo_der: e.target.value }))} /></Field>
          </div>
          <Field label="Audífono del stock (oído derecho)">
            <select style={selectStyle} value={form.stock_der_id||""} onChange={e => {
              const id = e.target.value;
              const item = data.stock?.find ? data.stock.find(s => s.id === id) : null;
              setForm(f => ({ ...f, stock_der_id: id, ...(item ? { marca_der: item.marca || f.marca_der, modelo_der: item.modelo || f.modelo_der } : {}) }));
            }}>
              <option value="">— Sin vincular —</option>
              {(data.stock||[]).filter(s => s.estado === "disponible" || s.estado === "reservado" || s.estado === "pedido_ba" || s.id === form.stock_der_id).map(s => (
                <option key={s.id} value={s.id}>{s.marca} {s.modelo} · {s.numero_serie || "S/N"} · {ESTADOS_STOCK[s.estado]?.label}</option>
              ))}
            </select>
          </Field>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", marginBottom: 8 }}>👂 Oído izquierdo</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 4 }}>
            <Field label="Marca"><input style={inputStyle} value={form.marca_izq||""} onChange={e => setForm(f => ({ ...f, marca_izq: e.target.value }))} /></Field>
            <Field label="Modelo"><input style={inputStyle} value={form.modelo_izq||""} onChange={e => setForm(f => ({ ...f, modelo_izq: e.target.value }))} /></Field>
          </div>
          <Field label="Audífono del stock (oído izquierdo)">
            <select style={selectStyle} value={form.stock_izq_id||""} onChange={e => {
              const id = e.target.value;
              const item = data.stock?.find ? data.stock.find(s => s.id === id) : null;
              setForm(f => ({ ...f, stock_izq_id: id, ...(item ? { marca_izq: item.marca || f.marca_izq, modelo_izq: item.modelo || f.modelo_izq } : {}) }));
            }}>
              <option value="">— Sin vincular —</option>
              {(data.stock||[]).filter(s => s.estado === "disponible" || s.estado === "reservado" || s.estado === "pedido_ba" || s.id === form.stock_izq_id).map(s => (
                <option key={s.id} value={s.id}>{s.marca} {s.modelo} · {s.numero_serie || "S/N"} · {ESTADOS_STOCK[s.estado]?.label}</option>
              ))}
            </select>
          </Field>
          <div style={{ height: 1, background: "#F0F0F0", margin: "10px 0 12px" }} />
          <Field label="Precio total ($)"><input type="number" style={inputStyle} value={form.precio} onChange={e => setForm(f => ({ ...f, precio: e.target.value }))} /></Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Monto OS ($)"><input type="number" style={inputStyle} value={form.obraSocialCubre} onChange={e => setForm(f => ({ ...f, obraSocialCubre: e.target.value }))} /></Field>
            <Field label="Condición OS">
              <select style={selectStyle} value={form.condicion_pago_os||""} onChange={e => setForm(f => ({ ...f, condicion_pago_os: e.target.value }))}>
                <option value="">—</option>
                {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Saldo paciente ($)"><input type="number" style={inputStyle} value={form.saldoPaciente} onChange={e => setForm(f => ({ ...f, saldoPaciente: e.target.value }))} /></Field>
            <Field label="Condición paciente">
              <select style={selectStyle} value={form.condicion_pago_paciente||""} onChange={e => setForm(f => ({ ...f, condicion_pago_paciente: e.target.value }))}>
                <option value="">—</option>
                {CONDICIONES_PAGO.map(c => <option key={c}>{c}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Observaciones"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={form.observaciones} onChange={e => setForm(f => ({ ...f, observaciones: e.target.value }))} /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
            <button onClick={() => setModal(null)} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}



// ─── COMPRAS ──────────────────────────────────────────────────────────────────

function Compras({ data, db, usuario }) {
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busquedaPac, setBusquedaPac] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("");
  const [form, setForm] = useState({ paciente_id: "", fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "", pagos: [] });
  const [insumoActual, setInsumoActual] = useState(insumoVacio());
  const [verDetalleCompra, setVerDetalleCompra] = useState(null);
  const [pagoForm, setPagoForm] = useState({ fecha: today(), monto: "", descripcion: "" });

  const pacNombre = (id) => { const p = data.pacientes.find(p => p.id === id); return p ? `${p.apellido}, ${p.nombre}` : "—"; };

  const compras = data.compras
    .filter(c => !filtroEstado || c.estado === filtroEstado)
    .filter(c => !busquedaPac || normalizar(pacNombre(c.paciente_id)).includes(normalizar(busquedaPac)));

  function saldoCompra(c) {
    const pagos = Array.isArray(c.pagos) ? c.pagos : [];
    const totalPagado = pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
    // Migración: si tiene seña vieja sin pagos registrados, la cuenta como un pago implícito
    const señaVieja = pagos.length === 0 ? (parseFloat(c.seña)||0) : 0;
    return (parseFloat(c.total)||0) - totalPagado - señaVieja;
  }

  async function agregarPagoCompra(compraId) {
    if (!pagoForm.monto || parseFloat(pagoForm.monto) <= 0) return alert("Ingresá un monto válido.");
    const c = data.compras.find(x => x.id === compraId);
    if (!c) return;
    const pagos = [...(Array.isArray(c.pagos) ? c.pagos : []), { ...pagoForm, id: uid() }];
    const totalPagadoNuevo = pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0);
    const nuevoEstado = totalPagadoNuevo >= (parseFloat(c.total)||0) ? "pagado" : "pendiente";
    await db.actualizarCompra({ ...c, pagos, estado: nuevoEstado });
    setPagoForm({ fecha: today(), monto: "", descripcion: "" });
    if (nuevoEstado === "pagado") alert("✅ ¡Insumo saldado completamente!");
  }

  function agregarInsumo() {
    if (!insumoActual.nombre) return;
    const nuevo = { ...insumoActual, id: uid() };
    setForm(f => {
      const nuevos = [...f.insumos, nuevo];
      const total = nuevos.reduce((s, i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
      return { ...f, insumos: nuevos, total: total > 0 ? String(total) : f.total };
    });
    setInsumoActual(i => insumoVacio(i.especial));
  }

  function quitarInsumo(id) {
    setForm(f => {
      const nuevos = f.insumos.filter(i => i.id !== id);
      const total = nuevos.reduce((s, i) => s + (parseFloat(i.precio)||0) * (parseInt(i.cantidad)||1), 0);
      return { ...f, insumos: nuevos, total: total > 0 ? String(total) : "" };
    });
  }

  async function guardar() {
    if (!form.paciente_id) return alert("Seleccioná un paciente.");
    if (form.insumos.length === 0) return alert("Agregá al menos un insumo.");
    setSaving(true);
    try {
      const compra = { ...form, total: parseFloat(form.total) || 0, seña: parseFloat(form.seña) || 0 };
      if (modal === "nuevo") await db.agregarCompra({ ...compra, creado_por: usuario?.nombre || "" });
      else await db.actualizarCompra({ ...compra, id: modal });
      setModal(null);
    } finally { setSaving(false); }
  }

  function editar(c) {
    setForm({ paciente_id: c.paciente_id || "", fecha: c.fecha, insumos: c.insumos || [], total: c.total || "", seña: c.seña || "", estado: c.estado, notas: c.notas || "" });
    setModal(c.id);
  }

  const totalPendiente = data.compras.filter(c => c.estado === "pendiente").reduce((s, c) => s + ((parseFloat(c.total) || 0) - (parseFloat(c.seña) || 0)), 0);

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginBottom: 20 }}>
        <div style={{ background: "#FEF3C7", border: "1.5px solid #FDE68A", borderRadius: 10, padding: "12px 16px" }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#92400E" }}>{data.compras.filter(c => c.estado === "pendiente").length}</div>
          <div style={{ fontSize: 12, color: "#92400E" }}>Con saldo pendiente</div>
        </div>
        <div style={{ background: "#FEE2E2", border: "1.5px solid #FECACA", borderRadius: 10, padding: "12px 16px" }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#991B1B" }}>${totalPendiente.toLocaleString("es-AR")}</div>
          <div style={{ fontSize: 12, color: "#991B1B" }}>Total adeudado</div>
        </div>
        <div style={{ background: "#D1FAE5", border: "1.5px solid #A7F3D0", borderRadius: 10, padding: "12px 16px" }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#065F46" }}>{data.compras.filter(c => c.estado === "pagado").length}</div>
          <div style={{ fontSize: 12, color: "#065F46" }}>Pagadas</div>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input style={{ ...inputStyle, width: 220, fontSize: 13 }} placeholder="🔍 Buscar paciente..." value={busquedaPac} onChange={e => setBusquedaPac(e.target.value)} />
          <button onClick={() => setFiltroEstado("")} style={{ ...btnSecondary, background: filtroEstado === "" ? "#1a1a2e" : "#F3F4F6", color: filtroEstado === "" ? "#fff" : "#374151", padding: "6px 14px", fontSize: 13 }}>Todos</button>
          <button onClick={() => setFiltroEstado("pendiente")} style={{ ...btnSecondary, background: filtroEstado === "pendiente" ? "#1a1a2e" : "#F3F4F6", color: filtroEstado === "pendiente" ? "#fff" : "#374151", padding: "6px 14px", fontSize: 13 }}>Pendientes</button>
          <button onClick={() => setFiltroEstado("pagado")} style={{ ...btnSecondary, background: filtroEstado === "pagado" ? "#1a1a2e" : "#F3F4F6", color: filtroEstado === "pagado" ? "#fff" : "#374151", padding: "6px 14px", fontSize: 13 }}>Pagados</button>
        </div>
        <button onClick={() => { setForm({ paciente_id: "", fecha: today(), insumos: [], total: "", seña: "", estado: "pendiente", notas: "", pagos: [] }); setModal("nuevo"); }} style={btnPrimary}>+ Nueva compra</button>
      </div>
      {compras.length === 0
        ? <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}><div style={{ fontSize: 40 }}>🛍️</div><div>No hay compras registradas</div></div>
        : <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {compras.map(c => {
            const saldo = saldoCompra(c);
            const pagos = Array.isArray(c.pagos) ? c.pagos : [];
            const activo = verDetalleCompra === c.id;
            return (
              <div key={c.id}>
                <div onClick={() => setVerDetalleCompra(activo ? null : c.id)} style={{ background: "#fff", border: `1.5px solid ${activo ? "#1a6b6b" : saldo > 0 ? "#FDE68A" : "#D1FAE5"}`, borderRadius: activo ? "12px 12px 0 0" : 12, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, cursor: "pointer" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>{pacNombre(c.paciente_id)}</div>
                    <div style={{ fontSize: 13, color: "#888", marginTop: 2 }}>
                      {(c.insumos || []).map(i => `${i.nombre}${i.cantidad > 1 ? ` x${i.cantidad}` : ""}`).join(" · ")}
                    </div>
                    <div style={{ fontSize: 13, marginTop: 4, display: "flex", gap: 12 }}>
                      <span style={{ color: "#374151" }}>Total: <b>${(parseFloat(c.total) || 0).toLocaleString("es-AR")}</b></span>
                      {pagos.length > 0 && <span style={{ color: "#059669" }}>{pagos.length} pago{pagos.length !== 1 ? "s" : ""} registrado{pagos.length !== 1 ? "s" : ""}</span>}
                      {saldo > 0 && <span style={{ color: "#DC2626", fontWeight: 700 }}>Debe: ${saldo.toLocaleString("es-AR")}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "#aaa", marginTop: 2 }}>{formatFecha(c.fecha)}</div>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <span style={{ background: saldo > 0 ? "#FEF3C7" : "#D1FAE5", color: saldo > 0 ? "#92400E" : "#065F46", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 700 }}>
                      {saldo > 0 ? "Pendiente" : "Pagado"}
                    </span>
                    <button onClick={e => { e.stopPropagation(); editar(c); }} style={{ ...btnSecondary, padding: "6px 12px", fontSize: 13 }}>Editar</button>
                    <button onClick={e => { e.stopPropagation(); if (window.confirm("¿Eliminar?")) db.eliminarCompra(c.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 8, padding: "6px 10px", fontSize: 13, cursor: "pointer" }}>✕</button>
                  </div>
                </div>
                {/* Panel de pagos expandido */}
                {activo && (
                  <div style={{ background: "#F8FAFC", border: "1.5px solid #1a6b6b", borderTop: "none", borderRadius: "0 0 12px 12px", padding: "14px 18px" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", marginBottom: 8 }}>💰 Historial de pagos</div>
                    {pagos.length === 0
                      ? <div style={{ fontSize: 12, color: "#aaa", marginBottom: 10 }}>Sin pagos registrados aún</div>
                      : <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 10 }}>
                        {pagos.map(p => (
                          <div key={p.id} style={{ display: "flex", justifyContent: "space-between", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: 6, padding: "5px 12px", fontSize: 12 }}>
                            <span style={{ color: "#888" }}>{formatFecha(p.fecha)}</span>
                            <span style={{ fontWeight: 700, color: "#065F46" }}>+${parseFloat(p.monto).toLocaleString("es-AR")}</span>
                            <span style={{ color: "#555" }}>{p.descripcion || "Pago"}</span>
                          </div>
                        ))}
                      </div>
                    }
                    {saldo > 0 && (
                      <div style={{ background: "#ECFDF5", border: "1px solid #A7F3D0", borderRadius: 8, padding: "8px 10px" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 2fr auto", gap: 6, alignItems: "end" }}>
                          <Field label="Fecha"><input type="date" style={inputStyle} value={pagoForm.fecha} onChange={e => setPagoForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
                          <Field label="Monto $"><input type="number" style={inputStyle} value={pagoForm.monto} onChange={e => setPagoForm(f => ({ ...f, monto: e.target.value }))} /></Field>
                          <Field label="Descripción"><input style={inputStyle} value={pagoForm.descripcion} onChange={e => setPagoForm(f => ({ ...f, descripcion: e.target.value }))} placeholder="Ej: Seña, Saldo final..." /></Field>
                          <button onClick={() => agregarPagoCompra(c.id)} style={{ ...btnPrimary, background: "linear-gradient(135deg,#065F46,#059669)", padding: "8px 10px", marginBottom: 14 }}>✓</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>}

      {modal && (
        <Modal title={modal === "nuevo" ? "Nueva compra de insumos" : "Editar compra"} onClose={() => setModal(null)}>
          <Field label="Paciente *">
            <SelectorPaciente pacientes={data.pacientes} value={form.paciente_id} onChange={id => setForm(f => ({ ...f, paciente_id: id }))} />
          </Field>
          <Field label="Fecha"><input type="date" style={inputStyle} value={form.fecha} onChange={e => setForm(f => ({ ...f, fecha: e.target.value }))} /></Field>
          <div style={{ background: "#F8FAFC", border: "1.5px solid #E5E7EB", borderRadius: 10, padding: "12px 14px", marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#374151", marginBottom: 10 }}>🛍️ Insumos</div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
              <Field label="Insumo">
                <select style={selectStyle} value={insumoActual.nombre} onChange={e => setInsumoActual(i => ({ ...i, nombre: e.target.value, precio: precioInsumo(e.target.value, i.especial) }))}>
                  {INSUMOS_LISTA.map(ins => <option key={ins}>{ins}</option>)}
                </select>
              </Field>
              <Field label="Cantidad"><input type="number" min="1" style={inputStyle} value={insumoActual.cantidad} onChange={e => setInsumoActual(i => ({ ...i, cantidad: parseInt(e.target.value) || 1 }))} /></Field>
              <Field label="Precio unit."><input type="number" style={inputStyle} value={insumoActual.precio} onChange={e => setInsumoActual(i => ({ ...i, precio: e.target.value }))} placeholder="$" /></Field>
              <button onClick={agregarInsumo} style={{ ...btnPrimary, padding: "8px 14px", marginBottom: 14 }}>+</button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#6B7280", marginBottom: 8, cursor: "pointer" }}>
              <input type="checkbox" checked={!!insumoActual.especial} onChange={e => { const esp = e.target.checked; setInsumoActual(i => ({ ...i, especial: esp, precio: precioInsumo(i.nombre, esp) })); }} />
              Precio especial (PAMI / Ministerio / Hospitales)
            </label>
            {form.insumos.length === 0
              ? <div style={{ fontSize: 13, color: "#aaa", textAlign: "center", padding: "8px 0" }}>Agregá insumos con el botón "+"</div>
              : <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {form.insumos.map(i => (
                  <div key={i.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fff", borderRadius: 8, padding: "6px 10px", border: "1px solid #E5E7EB" }}>
                    <span style={{ fontSize: 14 }}>{i.nombre} x{i.cantidad} {i.precio ? `— $${parseFloat(i.precio).toLocaleString("es-AR")}` : ""}</span>
                    <button onClick={() => quitarInsumo(i.id)} style={{ background: "none", border: "none", color: "#DC2626", cursor: "pointer", fontSize: 16 }}>×</button>
                  </div>
                ))}
              </div>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Total ($)"><input type="number" style={inputStyle} value={form.total} onChange={e => setForm(f => ({ ...f, total: e.target.value }))} /></Field>
            <Field label="Seña / pagado ($)"><input type="number" style={inputStyle} value={form.seña} onChange={e => setForm(f => ({ ...f, seña: e.target.value }))} /></Field>
          </div>
          {(parseFloat(form.total) > 0) && (
            <div style={{ background: (parseFloat(form.total) - parseFloat(form.seña || 0)) > 0 ? "#FEF3C7" : "#D1FAE5", borderRadius: 8, padding: "10px 14px", marginBottom: 14, fontSize: 14, fontWeight: 600, color: (parseFloat(form.total) - parseFloat(form.seña || 0)) > 0 ? "#92400E" : "#065F46" }}>
              Saldo a cobrar: ${((parseFloat(form.total) || 0) - (parseFloat(form.seña) || 0)).toLocaleString("es-AR")}
            </div>
          )}
          <Field label="Estado">
            <select style={selectStyle} value={form.estado} onChange={e => setForm(f => ({ ...f, estado: e.target.value }))}>
              <option value="pendiente">Pendiente de pago</option>
              <option value="pagado">Pagado</option>
            </select>
          </Field>
          <Field label="Notas"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 50 }} value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 6 }}>
            <button onClick={() => setModal(null)} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── APP PRINCIPAL ────────────────────────────────────────────────────────────

// ─── ESTADÍSTICAS ─────────────────────────────────────────────────────────────
function Estadisticas({ data }) {
  const [profExternos, setProfExternos] = useState([]);
  useEffect(() => {
    supabase.from("profesionales_externos").select("*").order("nombre")
      .then(({ data: d }) => { if (d) setProfExternos(d); });
  }, []);
  const [periodo, setPeriodo] = useState(6); // meses a mostrar

  function getMesLabel(dateStr) {
    if (!dateStr) return "";
    const [y, m] = dateStr.split("-");
    const meses = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
    return `${meses[parseInt(m)-1]} ${y}`;
  }

  function getMesKey(dateStr) {
    if (!dateStr) return "";
    return dateStr.slice(0, 7);
  }

  // Generar últimos N meses
  function ultimosMeses(n) {
    const meses = [];
    const hoy = new Date();
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
      const label = getMesLabel(key + "-01");
      meses.push({ key, label });
    }
    return meses;
  }

  const meses = ultimosMeses(periodo);

  // ── Turnos por mes ──
  const turnosPorMes = meses.map(m => ({
    ...m,
    total: data.turnos.filter(t => getMesKey(t.fecha) === m.key).length,
    realizados: data.turnos.filter(t => getMesKey(t.fecha) === m.key && t.estado === "realizado").length,
    cancelados: data.turnos.filter(t => getMesKey(t.fecha) === m.key && t.estado === "cancelado").length,
    ausentes: data.turnos.filter(t => getMesKey(t.fecha) === m.key && t.estado === "ausente").length,
  }));

  // ── Turnos por profesional ──
  const profesionales = [...new Set(data.turnos.map(t => t.profesional).filter(Boolean))];
  const turnosPorProf = profesionales.map(p => ({
    nombre: p,
    total: data.turnos.filter(t => t.profesional === p).length,
    realizados: data.turnos.filter(t => t.profesional === p && t.estado === "realizado").length,
  }));

  // ── Turnos por motivo ──
  const motivosMap = {};
  data.turnos.forEach(t => {
    const m = t.motivo || "Sin especificar";
    motivosMap[m] = (motivosMap[m] || 0) + 1;
  });
  const turnosPorMotivo = Object.entries(motivosMap).sort((a,b) => b[1]-a[1]).slice(0,8);

  // ── Tasa de ausentismo ──
  const totalRealizadosYAusentes = data.turnos.filter(t => ["realizado","ausente","cancelado"].includes(t.estado)).length;
  const totalAusentes = data.turnos.filter(t => t.estado === "ausente").length;
  const totalCancelados = data.turnos.filter(t => t.estado === "cancelado").length;
  const tasaAusentismo = totalRealizadosYAusentes > 0 ? Math.round((totalAusentes / totalRealizadosYAusentes) * 100) : 0;
  const tasaCancelacion = totalRealizadosYAusentes > 0 ? Math.round((totalCancelados / totalRealizadosYAusentes) * 100) : 0;

  // ── Pacientes nuevos por mes ──
  const pacientesPorMes = meses.map(m => ({
    ...m,
    total: data.pacientes.filter(p => p.created_at && getMesKey(p.created_at) === m.key).length,
  }));

  // ── Ventas por mes ──
  const ventasPorMes = meses.map(m => ({
    ...m,
    total: data.ventas.filter(v => getMesKey(v.fecha) === m.key && v.estado === "vendido").length,
    monto: data.ventas.filter(v => getMesKey(v.fecha) === m.key && v.estado === "vendido").reduce((s,v) => s + (parseFloat(v.precio)||0), 0),
  }));

  const totalVendidoGeneral = data.ventas.filter(v => v.estado === "vendido").reduce((s,v) => s + (parseFloat(v.precio)||0), 0);
  const maxTurnos = Math.max(...turnosPorMes.map(m => m.total), 1);
  const maxVentas = Math.max(...ventasPorMes.map(m => m.monto), 1);

  // ── Métricas interrelacionadas ────────────────────────────────────────────
  const mesActual = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}`;
  const visitasProfMes = profExternos.reduce((acc, p) =>
    acc + (p.seguimiento||[]).filter(s => (s.tipo==="Visita"||s.tipo==="Reunión") && (s.fecha||"").startsWith(mesActual)).length, 0);
  const totalDerivaciones = data.pacientes.filter(p => (p.derivado_por||p.derivadoPor||"").trim() !== "").length;
  const derivacionesMes = data.pacientes.filter(p => {
    const der = (p.derivado_por||p.derivadoPor||"").trim();
    const created = p.created_at || "";
    return der !== "" && created.startsWith(mesActual);
  }).length;
  const seleccionesMes = data.ventas.filter(v =>
    (v.fecha||"").startsWith(mesActual) && v.paciente_id &&
    ["seleccion","sin_presupuesto","ausente","presupuestado","aprobado","señado","subido_sios","facturado_os","vendido","perdido"].includes(v.estado)
  ).length;
  const ventasMesConcretadas = data.ventas
    .filter(v => (v.fecha||"").startsWith(mesActual) && v.estado === "vendido")
    .reduce((sum, v) => sum + contarAudifonos(v), 0);
  const convSeleccionVenta = seleccionesMes > 0 ? Math.round((ventasMesConcretadas/seleccionesMes)*100) : 0;
  const convDerivacionSeleccion = totalDerivaciones > 0 ? Math.round((seleccionesMes/totalDerivaciones)*100) : 0;

  const cardStyle = { background: "#fff", border: "1.5px solid #F0F0F0", borderRadius: 12, padding: "18px 20px", marginBottom: 16 };
  const sectionTitle = { fontWeight: 700, fontSize: 15, color: "#1a1a2e", marginBottom: 14 };

  function BarChart({ datos, campo, color, formatVal }) {
    const max = Math.max(...datos.map(d => d[campo]), 1);
    return (
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 80 }}>
        {datos.map(d => (
          <div key={d.key} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <div style={{ fontSize: 9, color: "#888", fontWeight: 600 }}>
              {formatVal ? formatVal(d[campo]) : d[campo]}
            </div>
            <div style={{
              width: "100%", background: color || "#4338CA", borderRadius: "4px 4px 0 0",
              height: `${Math.max((d[campo] / max) * 56, d[campo] > 0 ? 4 : 0)}px`,
              transition: "height 0.3s"
            }} />
            <div style={{ fontSize: 9, color: "#888", textAlign: "center", lineHeight: 1.2 }}>{d.label}</div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      {/* Selector período */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e" }}>📊 Estadísticas e informes</div>
        <div style={{ display: "flex", gap: 4, background: "#F3F4F6", borderRadius: 9, padding: 3 }}>
          {[[3,"3M"],[6,"6M"],[12,"1A"]].map(([v,l]) => (
            <button key={v} onClick={() => setPeriodo(v)} style={{
              background: periodo === v ? "#1a1a2e" : "transparent", color: periodo === v ? "#fff" : "#555",
              border: "none", borderRadius: 7, padding: "5px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer"
            }}>{l}</button>
          ))}
        </div>
      </div>

      {/* KPIs principales */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginBottom: 16 }}>
        {[
          { label: "Total pacientes", value: data.pacientes.length, color: "#4338CA", bg: "#EEF2FF", icon: "👤" },
          { label: "Total turnos", value: data.turnos.length, color: "#0891B2", bg: "#E0F2FE", icon: "📅" },
          { label: "Tasa ausentismo", value: `${tasaAusentismo}%`, color: "#DC2626", bg: "#FEE2E2", icon: "❌" },
          { label: "Tasa cancelación", value: `${tasaCancelacion}%`, color: "#D97706", bg: "#FEF3C7", icon: "🚫" },
          { label: "Total vendido", value: `$${totalVendidoGeneral.toLocaleString("es-AR")}`, color: "#166534", bg: "#F0FDF4", icon: "💰" },
        ].map(c => (
          <div key={c.label} style={{ background: c.bg, borderRadius: 10, padding: "12px 14px" }}>
            <div style={{ fontSize: 20, marginBottom: 4 }}>{c.icon}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: c.color }}>{c.value}</div>
            <div style={{ fontSize: 11, color: c.color, opacity: 0.8 }}>{c.label}</div>
          </div>
        ))}
      </div>

      {/* ── Funnel interrelacionado del mes ─────────────────────────────── */}
      <div style={{ ...cardStyle, marginBottom: 16 }}>
        <div style={{ ...sectionTitle }}>🔗 Embudo del mes — {["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"][new Date().getMonth()]} {new Date().getFullYear()}</div>
        
        {/* Funnel visual */}
        <div style={{ display: "flex", alignItems: "stretch", gap: 0, marginBottom: 20 }}>
          {[
            { label: "Visitas a prof.", value: visitasProfMes, icon: "🤝", color: "#4338CA", bg: "#EEF2FF", desc: "Visitas/reuniones realizadas" },
            { label: "Derivaciones nuevas", value: derivacionesMes, icon: "➡️", color: "#0891B2", bg: "#E0F2FE", desc: "Pacientes nuevos derivados" },
            { label: "Selecciones", value: seleccionesMes, icon: "👂", color: "#6D28D9", bg: "#F3E8FF", desc: "Pacientes que vinieron a selección" },
            { label: "Ventas concretadas", value: ventasMesConcretadas, icon: "🎉", color: "#065F46", bg: "#D1FAE5", desc: "Ventas cerradas" },
          ].map((s, i, arr) => {
            const prev = i > 0 ? arr[i-1].value : null;
            const pct = prev && prev > 0 ? Math.round((s.value / prev) * 100) : null;
            const barW = arr[0].value > 0 ? Math.max((s.value / arr[0].value) * 100, s.value > 0 ? 8 : 0) : 0;
            return (
              <div key={s.label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center" }}>
                {/* Flecha entre pasos */}
                {i > 0 && (
                  <div style={{ position: "relative", width: "100%", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: pct !== null ? (pct >= 50 ? "#065F46" : pct >= 20 ? "#92400E" : "#991B1B") : "#aaa",
                      background: pct !== null ? (pct >= 50 ? "#D1FAE5" : pct >= 20 ? "#FEF3C7" : "#FEE2E2") : "#F3F4F6",
                      borderRadius: 10, padding: "1px 7px" }}>
                      {pct !== null ? `${pct}% conv.` : "—"}
                    </div>
                  </div>
                )}
                {/* Barra + valor */}
                <div style={{ width: "100%", padding: "0 4px" }}>
                  <div style={{ background: s.bg, border: `2px solid ${s.color}44`, borderRadius: 10, padding: "12px 10px", textAlign: "center", position: "relative", overflow: "hidden" }}>
                    {/* Barra de fondo proporcional */}
                    <div style={{ position: "absolute", bottom: 0, left: 0, width: `${barW}%`, height: "100%", background: s.color, opacity: 0.08, transition: "width 0.5s" }} />
                    <div style={{ fontSize: 22, marginBottom: 2 }}>{s.icon}</div>
                    <div style={{ fontSize: 28, fontWeight: 900, color: s.color, lineHeight: 1 }}>{s.value}</div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: s.color, marginTop: 4, lineHeight: 1.3 }}>{s.label}</div>
                    <div style={{ fontSize: 10, color: "#888", marginTop: 3, lineHeight: 1.3 }}>{s.desc}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Métricas acumuladas totales */}
        <div style={{ borderTop: "1px solid #F0F0F0", paddingTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#555", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>Acumulado total</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
            {[
              { label: "Profesionales externos", value: profExternos.length, icon: "🏥", color: "#4338CA", bg: "#EEF2FF" },
              { label: "Total derivaciones históricas", value: totalDerivaciones, icon: "➡️", color: "#0891B2", bg: "#E0F2FE" },
              { label: "Total selecciones históricas", value: data.ventas.filter(v => v.paciente_id).length, icon: "👂", color: "#6D28D9", bg: "#F3E8FF" },
              { label: "Conv. selección → venta", value: `${convSeleccionVenta}%`, icon: "📈", color: convSeleccionVenta >= 50 ? "#065F46" : convSeleccionVenta >= 25 ? "#92400E" : "#991B1B", bg: convSeleccionVenta >= 50 ? "#D1FAE5" : convSeleccionVenta >= 25 ? "#FEF3C7" : "#FEE2E2" },
              { label: "Total ventas concretadas", value: data.ventas.filter(v => v.estado === "vendido").length, icon: "🎉", color: "#065F46", bg: "#D1FAE5" },
              { label: "Monto total vendido", value: `$${(totalVendidoGeneral/1000).toFixed(0)}k`, icon: "💰", color: "#166534", bg: "#F0FDF4" },
            ].map(s => (
              <div key={s.label} style={{ background: s.bg, borderRadius: 8, padding: "10px 12px", display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ fontSize: 20 }}>{s.icon}</span>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: s.color, lineHeight: 1 }}>{s.value}</div>
                  <div style={{ fontSize: 10, color: s.color, opacity: 0.8, lineHeight: 1.3 }}>{s.label}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Turnos por mes */}
      <div style={cardStyle}>
        <div style={sectionTitle}>📅 Turnos por mes</div>
        <BarChart datos={turnosPorMes} campo="total" color="#4338CA" />
        <div style={{ display: "flex", gap: 16, marginTop: 12, flexWrap: "wrap" }}>
          {turnosPorMes.map(m => (
            <div key={m.key} style={{ fontSize: 12, color: "#555" }}>
              <span style={{ fontWeight: 700 }}>{m.label}:</span> {m.total} turnos
              {m.ausentes > 0 && <span style={{ color: "#DC2626" }}> · {m.ausentes} ausentes</span>}
              {m.cancelados > 0 && <span style={{ color: "#D97706" }}> · {m.cancelados} cancelados</span>}
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {/* Ventas por mes */}
        <div style={cardStyle}>
          <div style={sectionTitle}>💰 Ventas por mes</div>
          <BarChart datos={ventasPorMes} campo="monto" color="#166534"
            formatVal={v => v > 0 ? `$${(v/1000).toFixed(0)}k` : "0"} />
          <div style={{ marginTop: 12 }}>
            {ventasPorMes.filter(m => m.total > 0).map(m => (
              <div key={m.key} style={{ fontSize: 12, color: "#555", marginBottom: 3 }}>
                <span style={{ fontWeight: 700 }}>{m.label}:</span> {m.total} ventas · <span style={{ color: "#166534", fontWeight: 600 }}>${m.monto.toLocaleString("es-AR")}</span>
              </div>
            ))}
            {ventasPorMes.every(m => m.total === 0) && <div style={{ color: "#aaa", fontSize: 13 }}>Sin ventas en el período</div>}
          </div>
        </div>

        {/* Pacientes nuevos */}
        <div style={cardStyle}>
          <div style={sectionTitle}>👤 Pacientes nuevos por mes</div>
          <BarChart datos={pacientesPorMes} campo="total" color="#0891B2" />
          <div style={{ marginTop: 12 }}>
            {pacientesPorMes.filter(m => m.total > 0).map(m => (
              <div key={m.key} style={{ fontSize: 12, color: "#555", marginBottom: 3 }}>
                <span style={{ fontWeight: 700 }}>{m.label}:</span> {m.total} pacientes nuevos
              </div>
            ))}
            {pacientesPorMes.every(m => m.total === 0) && <div style={{ color: "#aaa", fontSize: 13 }}>Sin datos de fecha de creación</div>}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {/* Por profesional */}
        <div style={cardStyle}>
          <div style={sectionTitle}>👩‍⚕️ Turnos por profesional</div>
          {turnosPorProf.length === 0
            ? <div style={{ color: "#aaa", fontSize: 13 }}>Sin datos</div>
            : turnosPorProf.map(p => (
              <div key={p.nombre} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{p.nombre}</span>
                  <span style={{ fontSize: 13, color: "#555" }}>{p.total} turnos</span>
                </div>
                <div style={{ background: "#F3F4F6", borderRadius: 6, height: 8, overflow: "hidden" }}>
                  <div style={{ background: "#4338CA", height: "100%", width: `${(p.total / data.turnos.length) * 100}%`, borderRadius: 6 }} />
                </div>
                <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>{p.realizados} realizados</div>
              </div>
            ))
          }
        </div>

        {/* Por motivo */}
        <div style={cardStyle}>
          <div style={sectionTitle}>🎯 Turnos por motivo</div>
          {turnosPorMotivo.length === 0
            ? <div style={{ color: "#aaa", fontSize: 13 }}>Sin datos</div>
            : turnosPorMotivo.map(([motivo, cant]) => (
              <div key={motivo} style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                  <span style={{ fontSize: 12, fontWeight: 500, color: "#374151" }}>{motivo}</span>
                  <span style={{ fontSize: 12, color: "#555", fontWeight: 700 }}>{cant}</span>
                </div>
                <div style={{ background: "#F3F4F6", borderRadius: 6, height: 6, overflow: "hidden" }}>
                  <div style={{ background: "#0891B2", height: "100%", width: `${(cant / data.turnos.length) * 100}%`, borderRadius: 6 }} />
                </div>
              </div>
            ))
          }
        </div>
      </div>

      {/* Estados de turnos */}
      <div style={cardStyle}>
        <div style={sectionTitle}>📋 Resumen de estados</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
          {Object.entries(COLORES_ESTADO).map(([estado, c]) => {
            const cant = data.turnos.filter(t => t.estado === estado).length;
            const pct = data.turnos.length > 0 ? Math.round((cant / data.turnos.length) * 100) : 0;
            return (
              <div key={estado} style={{ background: c.bg, borderRadius: 10, padding: "10px 12px", textAlign: "center" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: c.color }}>{cant}</div>
                <div style={{ fontSize: 11, color: c.color, fontWeight: 600 }}>{c.label}</div>
                <div style={{ fontSize: 10, color: c.color, opacity: 0.7 }}>{pct}%</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Etiquetas de pacientes */}
      {(() => {
        try {
          const custom = JSON.parse(localStorage.getItem("etiquetas_custom") || "[]");
          const todas = [...ETIQUETAS_DEFAULT, ...custom];
          const conEtiquetas = todas.map(e => ({
            ...e,
            total: data.pacientes.filter(p => (p.etiquetas||[]).includes(e.id)).length
          })).filter(e => e.total > 0);
          if (conEtiquetas.length === 0) return null;
          return (
            <div style={cardStyle}>
              <div style={sectionTitle}>🏷️ Pacientes por etiqueta</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {conEtiquetas.map(e => (
                  <div key={e.id} style={{ background: e.bg, border: `1.5px solid ${e.color}33`, borderRadius: 10, padding: "10px 16px", textAlign: "center" }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: e.color }}>{e.total}</div>
                    <div style={{ fontSize: 12, color: e.color, fontWeight: 600 }}>{e.label}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        } catch { return null; }
      })()}

      {/* Derivaciones por profesional */}
      {(() => {
        try {
          const profs = profExternos || [];
          if (profs.length === 0) return null;
          const conDerivaciones = profs.map(p => ({
            ...p,
            pacientes: data.pacientes.filter(pac =>
              coincideDerivante(pac.derivado_por || pac.derivadoPor || "", p.nombre)
            )
          })).filter(p => p.pacientes.length > 0).sort((a, b) => b.pacientes.length - a.pacientes.length);
          if (conDerivaciones.length === 0) return null;
          return (
            <div style={cardStyle}>
              <div style={sectionTitle}>🏥 Derivaciones por profesional externo</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {conDerivaciones.map(p => (
                  <div key={p.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5, alignItems: "center" }}>
                      <div>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>{p.nombre}</span>
                        {p.especialidad && <span style={{ fontSize: 12, color: "#888", marginLeft: 8 }}>{p.especialidad}</span>}
                      </div>
                      <span style={{ background: "#D1FAE5", color: "#065F46", borderRadius: 20, padding: "2px 10px", fontSize: 12, fontWeight: 700 }}>{p.pacientes.length} paciente{p.pacientes.length !== 1 ? "s" : ""}</span>
                    </div>
                    <div style={{ background: "#F3F4F6", borderRadius: 6, height: 8, overflow: "hidden", marginBottom: 6 }}>
                      <div style={{ background: "#059669", height: "100%", borderRadius: 6, width: `${(p.pacientes.length / data.pacientes.length) * 100}%` }} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {p.pacientes.slice(0, 6).map(pac => (
                        <span key={pac.id} style={{ background: "#F0FDF4", color: "#065F46", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 500 }}>
                          {pac.apellido}, {pac.nombre}
                        </span>
                      ))}
                      {p.pacientes.length > 6 && <span style={{ fontSize: 11, color: "#aaa" }}>+{p.pacientes.length - 6} más</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        } catch { return null; }
      })()}
    </div>
  );
}


// ─── PROFESIONALES ────────────────────────────────────────────────────────────
// ─── PROFESIONALES EXTERNOS ───────────────────────────────────────────────────
function useProfesionalesExternos() {
  const [profesionales, setProfesionales] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    cargar();
    // Realtime
    const chName = "realtime-prof-" + Math.random().toString(36).slice(2,7);
    const ch = supabase.channel(chName)
      .on("postgres_changes", { event: "*", schema: "public", table: "profesionales_externos" }, () => cargar())
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  async function cargar() {
    const { data } = await supabase.from("profesionales_externos").select("*").order("nombre");
    if (data) setProfesionales(data);
    setLoading(false);
  }

  async function agregar(prof) {
    const { data: row } = await supabase.from("profesionales_externos")
      .insert({ ...prof, seguimiento: prof.seguimiento || [] }).select().single();
    if (row) setProfesionales(p => [...p, row]);
    return row;
  }

  async function actualizar(prof) {
    await supabase.from("profesionales_externos").update(prof).eq("id", prof.id);
    setProfesionales(p => p.map(x => x.id === prof.id ? prof : x));
  }

  async function eliminar(id) {
    await supabase.from("profesionales_externos").delete().eq("id", id);
    setProfesionales(p => p.filter(x => x.id !== id));
  }

  async function agregarSeguimiento(profId, entrada) {
    const prof = profesionales.find(p => p.id === profId);
    if (!prof) return;
    const nuevaSeg = [...(prof.seguimiento || []), { ...entrada, id: uid() }];
    await actualizar({ ...prof, seguimiento: nuevaSeg });
  }

  return { profesionales, loading, agregar, actualizar, eliminar, agregarSeguimiento };
}

// ─── DERIVADORES (Profesionales externos + Obras Sociales) ────────────────────
const TIPOS_SEGUIMIENTO_PROF = ["Visita", "Llamada", "Email", "Derivación recibida", "Derivación enviada", "Reunión", "Otro"];
const ESPECIALIDADES = ["Médico clínico", "Fonoaudiólogo/a", "Otorrinolaringólogo/a", "Neurólogo/a", "Pediatra", "Geriatra", "Psicólogo/a", "Kinesiólogo/a", "Otro"];

const TIPO_COLOR_SEG = {
  "Visita":              { bg: "#EEF2FF", c: "#4338CA" },
  "Llamada":             { bg: "#DBEAFE", c: "#1E40AF" },
  "Email":               { bg: "#E0F2FE", c: "#075985" },
  "Derivación recibida": { bg: "#D1FAE5", c: "#065F46" },
  "Derivación enviada":  { bg: "#FEF3C7", c: "#92400E" },
  "Reunión":             { bg: "#EDE9FE", c: "#5B21B6" },
  "Otro":                { bg: "#F3F4F6", c: "#374151" },
};

// Tabla obras_sociales en supabase — si no existe se usa tabla prof_externos con tipo="os"
// Usamos la misma tabla profesionales_externos con campo tipo: "profesional" | "obra_social"
function useDerivadores() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-prof-der-" + Math.random().toString(36).slice(2,7))
      .on("postgres_changes", { event: "*", schema: "public", table: "profesionales_externos" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  async function cargar() {
    const { data } = await supabase.from("profesionales_externos").select("*").order("nombre");
    if (data) setItems(data);
    setLoading(false);
  }

  async function agregar(item) {
    const { data: row } = await supabase.from("profesionales_externos").insert({ ...item, seguimiento: item.seguimiento || [] }).select().single();
    if (row) setItems(s => [...s, row]);
    return row;
  }
  async function actualizar(item) {
    await supabase.from("profesionales_externos").update(item).eq("id", item.id);
    setItems(s => s.map(x => x.id === item.id ? item : x));
  }
  async function eliminar(id) {
    await supabase.from("profesionales_externos").delete().eq("id", id);
    setItems(s => s.filter(x => x.id !== id));
  }
  async function agregarSeguimiento(id, entrada, editId) {
    const item = items.find(x => x.id === id);
    if (!item) return;
    const listaActual = item.seguimiento || [];
    const seg = editId
      ? listaActual.map(s => s.id === editId ? { ...s, ...entrada, id: editId } : s)
      : [...listaActual, { ...entrada, id: uid() }];
    await actualizar({ ...item, seguimiento: seg });
  }

  return { items, loading, agregar, actualizar, eliminar, agregarSeguimiento };
}

const FORM_PROF_VACIO = { nombre: "", especialidad: "", institucion: "", telefono: "", email: "", localidad: "", alias_cbu: "", notas: "", tipo: "profesional" };
const FORM_OS_VACIO = { nombre: "", especialidad: "Obra Social", institucion: "", telefono: "", email: "", localidad: "", alias_cbu: "", notas: "", tipo: "obra_social" };

function Profesionales({ data }) {
  const { items, loading, agregar, actualizar, eliminar, agregarSeguimiento } = useDerivadores();
  const [subTab, setSubTab] = useState("profesionales");
  const [modal, setModal] = useState(null);
  const [verSeg, setVerSeg] = useState(null);
  const [verDerivados, setVerDerivados] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(FORM_PROF_VACIO);
  const [segForm, setSegForm] = useState({ fecha: today(), tipo: "Visita", descripcion: "", proxContacto: "" });
  const [segModal, setSegModal] = useState(false);
  const [segEditId, setSegEditId] = useState(null);

  // Separar por tipo
  const profesionales = items.filter(x => x.tipo !== "obra_social");
  const obrasSociales = items.filter(x => x.tipo === "obra_social");
  const lista = (subTab === "profesionales" ? profesionales : obrasSociales)
    .filter(p => busqueda === "" || `${p.nombre} ${p.especialidad||""} ${p.institucion||""}`.toLowerCase().includes(busqueda.toLowerCase()));

  // Stats
  const hoy = new Date();
  const mesActivo = `${hoy.getFullYear()}-${String(hoy.getMonth()+1).padStart(2,"0")}`;
  const MESES_N = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  const totalDerivaciones = data.pacientes.filter(p => (p.derivado_por||p.derivadoPor||"").trim()!=="").length;
  const visitasMes = profesionales.reduce((acc,p) =>
    acc + (p.seguimiento||[]).filter(s=>(s.tipo==="Visita"||s.tipo==="Reunión")&&(s.fecha||"").startsWith(mesActivo)).length, 0);

  const [objetivoVisitas, setObjetivoVisitas] = useState(4);
  const [editandoObj, setEditandoObj] = useState(false);
  const [nuevoObj, setNuevoObj] = useState(4);

  useEffect(() => {
    supabase.from("auditoria").select("datos_nuevos").eq("tabla","objetivo_visitas")
      .order("created_at",{ascending:false}).limit(1)
      .then(({data:rows})=>{ if(rows&&rows[0]?.datos_nuevos?.objetivo) setObjetivoVisitas(rows[0].datos_nuevos.objetivo); });
  }, []);

  const pctV = Math.min(100, Math.round((visitasMes/objetivoVisitas)*100));
  const colV = pctV>=100?"#065F46":pctV>=60?"#1a6b6b":pctV>=30?"#92400E":"#991B1B";
  const bgV = pctV>=100?"#D1FAE5":pctV>=60?"#e0f4f4":pctV>=30?"#FEF3C7":"#FEE2E2";

  function pacientesPorProf(nombre) {
    return data.pacientes.filter(p => coincideDerivante(p.derivado_por||p.derivadoPor||"", nombre));
  }
  function derivCount(nombre) { return pacientesPorProf(nombre).length; }

  // ── Unificar duplicados ──────────────────────────────────────────────────
  // 1) Médicos repetidos dentro del catálogo (ej: "Dra Principi" y "Daniela Principi").
  // 2) Fichas/ventas cuyo "Derivado por" no es exactamente un nombre del catálogo pero coincide con uno solo.
  const [verUnificar, setVerUnificar] = useState(false);
  const [unificando, setUnificando] = useState(false);
  const pesoNombre = p => palabrasDerivante(p.nombre).length * 1000 + (p.seguimiento || []).length;

  const gruposDupCatalogo = (() => {
    const grupos = [];
    profesionales.forEach(p => {
      const g = grupos.find(gr => gr.some(x => coincideDerivante(x.nombre, p.nombre)));
      if (g) g.push(p); else grupos.push([p]);
    });
    return grupos.filter(g => g.length > 1).map(g => [...g].sort((a,b) => pesoNombre(b) - pesoNombre(a)));
  })();

  const analisisFichas = (() => {
    const nombresCat = new Set(profesionales.map(p => p.nombre));
    const porDestino = {}, ambiguos = {}, sinCatalogo = {};
    const regs = [
      ...data.pacientes.map(p => ({ tabla: "pacientes", id: p.id, txt: (p.derivadoPor || p.derivado_por || "").trim() })),
      ...data.ventas.map(v => ({ tabla: "ventas", id: v.id, txt: (v.derivado_por || "").trim() })),
    ];
    regs.forEach(r => {
      if (!r.txt || nombresCat.has(r.txt)) return;
      if (obrasSociales.some(o => normalizar(o.nombre) === normalizar(r.txt))) return;
      const cands = profesionales.filter(p => coincideDerivante(r.txt, p.nombre));
      const destino = cands.length === 1 ? porDestino : cands.length > 1 ? ambiguos : sinCatalogo;
      const k = cands.length === 1 ? cands[0].nombre : r.txt;
      if (!destino[k]) destino[k] = { nombre: k, cands: cands.map(c => c.nombre), regs: [] };
      destino[k].regs.push(r);
    });
    return { porDestino: Object.values(porDestino), ambiguos: Object.values(ambiguos), sinCatalogo: Object.values(sinCatalogo) };
  })();
  const pendientesUnificar = gruposDupCatalogo.length + analisisFichas.porDestino.length;

  const contarRegs = regs => {
    const np = regs.filter(r => r.tabla === "pacientes").length, nv = regs.filter(r => r.tabla === "ventas").length;
    return [np && `${np} paciente${np !== 1 ? "s" : ""}`, nv && `${nv} venta${nv !== 1 ? "s" : ""}`].filter(Boolean).join(", ");
  };

  async function renombrarRegistros(regs, nombre) {
    for (const tabla of ["pacientes", "ventas"]) {
      const ids = regs.filter(r => r.tabla === tabla).map(r => r.id);
      if (!ids.length) continue;
      const { error } = await supabase.from(tabla).update({ derivado_por: nombre }).in("id", ids);
      if (error) throw error;
    }
  }

  async function unificarFichas(grupos) {
    if (!grupos.length) return;
    const total = grupos.reduce((s, g) => s + g.regs.length, 0);
    if (!window.confirm(`Se va a reemplazar el "Derivado por" en ${total} registro${total !== 1 ? "s" : ""} por el nombre del catálogo. ¿Continuar?`)) return;
    setUnificando(true);
    try {
      for (const g of grupos) {
        const textos = [...new Set(g.regs.map(r => r.txt))];
        await renombrarRegistros(g.regs, g.nombre);
        await logAuditoria(window.__sonaraUsuario, "EDITAR", "pacientes",
          `Derivante unificado: ${textos.map(t => `"${t}"`).join(", ")} → "${g.nombre}" (${contarRegs(g.regs)})`,
          { textos }, { nombre: g.nombre, registros: g.regs });
      }
    } catch (e) { alert(`No se pudo unificar: ${e.message || e}`); }
    finally { setUnificando(false); }
  }

  async function fusionarCatalogo(grupo, principal) {
    const otros = grupo.filter(p => p.id !== principal.id);
    if (!window.confirm(`Se van a fusionar ${grupo.map(p => `"${p.nombre}"`).join(" y ")} en "${principal.nombre}".\n\nEl seguimiento y los datos de contacto pasan a "${principal.nombre}", las fichas y ventas se actualizan, y se borran los demás del catálogo. ¿Continuar?`)) return;
    setUnificando(true);
    try {
      const fusionado = { ...principal };
      ["especialidad", "institucion", "telefono", "email", "localidad", "alias_cbu"].forEach(c => {
        if (!(fusionado[c] || "").trim()) fusionado[c] = otros.map(o => o[c]).find(v => (v || "").trim()) || fusionado[c] || "";
      });
      fusionado.notas = [principal.notas, ...otros.map(o => o.notas)].filter(n => (n || "").trim()).join(" · ");
      fusionado.seguimiento = [principal, ...otros].flatMap(p => p.seguimiento || []).sort((a,b) => (a.fecha || "").localeCompare(b.fecha || ""));
      await actualizar(fusionado);
      const nombresOtros = new Set(otros.map(o => o.nombre));
      const regs = [
        ...data.pacientes.filter(p => nombresOtros.has((p.derivadoPor || p.derivado_por || "").trim())).map(p => ({ tabla: "pacientes", id: p.id })),
        ...data.ventas.filter(v => nombresOtros.has((v.derivado_por || "").trim())).map(v => ({ tabla: "ventas", id: v.id })),
      ];
      await renombrarRegistros(regs, principal.nombre);
      for (const o of otros) await eliminar(o.id);
      await logAuditoria(window.__sonaraUsuario, "EDITAR", "profesionales_externos",
        `Derivadores fusionados: ${otros.map(o => `"${o.nombre}"`).join(", ")} → "${principal.nombre}"${regs.length ? ` (${contarRegs(regs)})` : ""}`,
        otros, fusionado);
    } catch (e) { alert(`No se pudo fusionar: ${e.message || e}`); }
    finally { setUnificando(false); }
  }

  function abrirNuevo() {
    setForm(subTab === "profesionales" ? FORM_PROF_VACIO : FORM_OS_VACIO);
    setModal("nuevo");
  }
  function abrirEditar(p) {
    setForm({ nombre:p.nombre, especialidad:p.especialidad||"", institucion:p.institucion||"", telefono:p.telefono||"", email:p.email||"", localidad:p.localidad||"", alias_cbu:p.alias_cbu||"", notas:p.notas||"", tipo:p.tipo||"profesional" });
    setModal(p.id);
  }
  async function guardar() {
    if (!form.nombre) return alert("El nombre es obligatorio.");
    setSaving(true);
    try {
      if (modal==="nuevo") await agregar(form);
      else await actualizar({ ...items.find(p=>p.id===modal), ...form });
      setModal(null);
    } finally { setSaving(false); }
  }
  function guardarSeguimiento() {
    if (!segForm.descripcion) return alert("Escribí una descripción.");
    agregarSeguimiento(verSeg, segForm, segEditId);
    setSegModal(false);
    setSegForm({ fecha:today(), tipo:"Visita", descripcion:"", proxContacto:"" });
    setSegEditId(null);
  }
  function editarContacto(s) {
    setSegForm({ fecha: s.fecha || today(), tipo: s.tipo || "Visita", descripcion: s.descripcion || "", proxContacto: s.proxContacto || "" });
    setSegEditId(s.id);
    setSegModal(true);
  }
  function cancelarEdicionContacto() {
    setSegModal(false);
    setSegForm({ fecha:today(), tipo:"Visita", descripcion:"", proxContacto:"" });
    setSegEditId(null);
  }
  const profActual = items.find(p=>p.id===verSeg);

  return (
    <div>
      {/* Header */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
        <div style={{ fontSize:18, fontWeight:700, color:"#1a1a2e" }}>🔗 Derivadores</div>
        <div style={{ display:"flex", gap:8 }}>
          <button onClick={()=>setVerUnificar(true)} style={{ ...btnSecondary, background: pendientesUnificar ? "#FEF3C7" : "#F3F4F6", color: pendientesUnificar ? "#92400E" : "#374151" }}>
            🧹 Unificar duplicados{pendientesUnificar ? ` (${pendientesUnificar})` : ""}
          </button>
          <button onClick={abrirNuevo} style={btnPrimary}>+ Nuevo</button>
        </div>
      </div>

      {verUnificar && (
        <Modal title="🧹 Unificar derivantes duplicados" onClose={()=>!unificando && setVerUnificar(false)}>
          {unificando && <div style={{ background:"#EEF2FF", color:"#4338CA", borderRadius:8, padding:"8px 12px", fontSize:13, fontWeight:600, marginBottom:12 }}>⏳ Guardando cambios...</div>}

          {pendientesUnificar === 0 && analisisFichas.ambiguos.length === 0 && (
            <div style={{ textAlign:"center", padding:"20px 0", color:"#065F46", fontWeight:600 }}>✅ No hay derivantes duplicados.</div>
          )}

          {gruposDupCatalogo.length > 0 && (
            <div style={{ marginBottom:18 }}>
              <div style={{ fontSize:12, fontWeight:700, color:"#92400E", textTransform:"uppercase", marginBottom:4 }}>Repetidos en el catálogo</div>
              <div style={{ fontSize:12, color:"#666", marginBottom:8 }}>Elegí con qué nombre queda. Se juntan el seguimiento y los datos, y se actualizan las fichas.</div>
              {gruposDupCatalogo.map(g => (
                <div key={g.map(p=>p.id).join("-")} style={{ background:"#FFFBEB", border:"1px solid #FDE68A", borderRadius:8, padding:"10px 12px", marginBottom:8 }}>
                  {g.map(p => (
                    <div key={p.id} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, padding:"4px 0" }}>
                      <div style={{ fontSize:13 }}>
                        <span style={{ fontWeight:700 }}>{p.nombre}</span>
                        <span style={{ color:"#888", fontSize:12 }}> · {derivCount(p.nombre)} pac. · {(p.seguimiento||[]).length} seguim.</span>
                      </div>
                      <button disabled={unificando} onClick={()=>fusionarCatalogo(g, p)} style={{ ...btnPrimary, padding:"5px 10px", fontSize:12, whiteSpace:"nowrap" }}>Dejar este</button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {analisisFichas.porDestino.length > 0 && (
            <div style={{ marginBottom:18 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                <div style={{ fontSize:12, fontWeight:700, color:"#1a6b6b", textTransform:"uppercase" }}>Fichas escritas distinto al catálogo</div>
                <button disabled={unificando} onClick={()=>unificarFichas(analisisFichas.porDestino)} style={{ ...btnPrimary, padding:"5px 12px", fontSize:12 }}>Unificar todas</button>
              </div>
              {analisisFichas.porDestino.map(g => (
                <div key={g.nombre} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, background:"#F0FDFA", border:"1px solid #CCFBF1", borderRadius:8, padding:"8px 12px", marginBottom:6 }}>
                  <div style={{ fontSize:13 }}>
                    {[...new Set(g.regs.map(r=>r.txt))].map(t => <div key={t} style={{ color:"#92400E" }}>"{t}"</div>)}
                    <div>→ <b>{g.nombre}</b> <span style={{ color:"#888", fontSize:12 }}>({contarRegs(g.regs)})</span></div>
                  </div>
                  <button disabled={unificando} onClick={()=>unificarFichas([g])} style={{ ...btnSecondary, padding:"5px 10px", fontSize:12 }}>Unificar</button>
                </div>
              ))}
            </div>
          )}

          {analisisFichas.ambiguos.length > 0 && (
            <div style={{ marginBottom:18 }}>
              <div style={{ fontSize:12, fontWeight:700, color:"#991B1B", textTransform:"uppercase", marginBottom:4 }}>Para revisar a mano</div>
              <div style={{ fontSize:12, color:"#666", marginBottom:8 }}>Coinciden con más de un médico del catálogo. {gruposDupCatalogo.length > 0 && "Si son el mismo, fusionalos arriba primero."}</div>
              {analisisFichas.ambiguos.map(g => (
                <div key={g.nombre} style={{ fontSize:13, background:"#FEF2F2", borderRadius:8, padding:"6px 12px", marginBottom:6 }}>
                  "<b>{g.nombre}</b>" ({contarRegs(g.regs)}) → ¿{g.cands.join(" o ")}?
                </div>
              ))}
            </div>
          )}

          {analisisFichas.sinCatalogo.length > 0 && (
            <div>
              <div style={{ fontSize:12, fontWeight:700, color:"#555", textTransform:"uppercase", marginBottom:4 }}>No están en el catálogo</div>
              <div style={{ fontSize:12, color:"#888", marginBottom:6 }}>Si querés unificarlos, cargalos con "+ Nuevo" y volvé a abrir esta ventana.</div>
              <div style={{ fontSize:12, color:"#555" }}>{analisisFichas.sinCatalogo.map(g => `${g.nombre} (${g.regs.length})`).join(" · ")}</div>
            </div>
          )}
        </Modal>
      )}

      {/* Stats row */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:10, marginBottom:16 }}>
        <div style={{ background:"#EEF2FF", border:"1.5px solid #C7D2FE", borderRadius:12, padding:"12px 16px", textAlign:"center" }}>
          <div style={{ fontSize:26, fontWeight:800, color:"#4338CA" }}>{profesionales.length}</div>
          <div style={{ fontSize:11, color:"#4338CA", fontWeight:600 }}>🏥 Profesionales</div>
        </div>
        <div style={{ background:"#D1FAE5", border:"1.5px solid #A7F3D0", borderRadius:12, padding:"12px 16px", textAlign:"center" }}>
          <div style={{ fontSize:26, fontWeight:800, color:"#065F46" }}>{totalDerivaciones}</div>
          <div style={{ fontSize:11, color:"#065F46", fontWeight:600 }}>👥 Total derivaciones</div>
        </div>
        <div style={{ background:bgV, border:`1.5px solid ${colV}44`, borderRadius:12, padding:"12px 14px", position:"relative" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:6 }}>
            <div>
              <div style={{ fontSize:11, fontWeight:700, color:colV }}>🤝 Visitas {MESES_N[hoy.getMonth()]}</div>
              <div style={{ fontSize:22, fontWeight:800, color:colV }}>{visitasMes} / {objetivoVisitas}</div>
            </div>
            <div style={{ fontSize:16, fontWeight:800, color:colV }}>{pctV}%</div>
          </div>
          <div style={{ background:"rgba(255,255,255,0.5)", borderRadius:20, height:7, overflow:"hidden", marginBottom:4 }}>
            <div style={{ height:"100%", width:`${pctV}%`, background:colV, borderRadius:20, transition:"width 0.4s" }} />
          </div>
          {pctV>=100
            ? <div style={{ fontSize:10, color:colV, fontWeight:700 }}>🎉 ¡Objetivo alcanzado!</div>
            : <div style={{ fontSize:10, color:"#666" }}>Faltan {objetivoVisitas-visitasMes} visitas</div>
          }
          {editandoObj ? (
            <div style={{ display:"flex", gap:4, marginTop:5 }}>
              <input type="number" min="1" value={nuevoObj} onChange={e=>setNuevoObj(parseInt(e.target.value)||1)} style={{ ...inputStyle, width:50, padding:"3px 6px", fontSize:12 }} />
              <button onClick={async()=>{ setObjetivoVisitas(nuevoObj); await supabase.from("auditoria").insert({usuario:window.__sonaraUsuario||"Sistema",accion:"CONFIG",tabla:"objetivo_visitas",descripcion:`Objetivo visitas actualizado a ${nuevoObj}`,datos_nuevos:{objetivo:nuevoObj}}); setEditandoObj(false); }} style={{...btnPrimary,padding:"3px 8px",fontSize:11}}>✓</button>
              <button onClick={()=>setEditandoObj(false)} style={{...btnSecondary,padding:"3px 6px",fontSize:11}}>✕</button>
            </div>
          ) : (
            <button onClick={()=>{setNuevoObj(objetivoVisitas);setEditandoObj(true);}} style={{ background:"rgba(255,255,255,0.7)", border:"none", borderRadius:5, padding:"2px 7px", fontSize:10, cursor:"pointer", color:"#555", marginTop:4 }}>✎ Cambiar objetivo</button>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div style={{ display:"flex", gap:4, background:"#F3F4F6", borderRadius:10, padding:4, marginBottom:14, width:"fit-content" }}>
        <button onClick={()=>{setSubTab("profesionales");setBusqueda("");}}
          style={{ background:subTab==="profesionales"?"#1a6b6b":"transparent", color:subTab==="profesionales"?"#fff":"#555", border:"none", borderRadius:8, padding:"8px 20px", fontSize:13, fontWeight:700, cursor:"pointer" }}>
          👩‍⚕️ Profesionales externos <span style={{ background:"rgba(255,255,255,0.25)", borderRadius:10, padding:"1px 6px", fontSize:11 }}>{profesionales.length}</span>
        </button>
        <button onClick={()=>{setSubTab("obras_sociales");setBusqueda("");}}
          style={{ background:subTab==="obras_sociales"?"#4338CA":"transparent", color:subTab==="obras_sociales"?"#fff":"#555", border:"none", borderRadius:8, padding:"8px 20px", fontSize:13, fontWeight:700, cursor:"pointer" }}>
          🏥 Obras sociales / Entidades <span style={{ background:"rgba(255,255,255,0.25)", borderRadius:10, padding:"1px 6px", fontSize:11 }}>{obrasSociales.length}</span>
        </button>
      </div>

      <input style={{ ...inputStyle, maxWidth:320, marginBottom:14 }} placeholder="Buscar por nombre..." value={busqueda} onChange={e=>setBusqueda(e.target.value)} />

      {/* Lista */}
      {loading
        ? <div style={{ textAlign:"center", padding:40, color:"#aaa" }}>⏳ Cargando...</div>
        : lista.length===0
        ? <div style={{ textAlign:"center", padding:40, color:"#aaa" }}>
            <div style={{ fontSize:40 }}>{subTab==="profesionales"?"👩‍⚕️":"🏥"}</div>
            <div>No hay {subTab==="profesionales"?"profesionales":"obras sociales"} cargados</div>
          </div>
        : <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(270px, 1fr))", gap:12 }}>
          {lista.map(p => {
            const derivaciones = subTab==="profesionales" ? derivCount(p.nombre) : 0;
            const ultSeg = (p.seguimiento||[]).slice(-1)[0];
            const esOS = p.tipo==="obra_social";
            const accentColor = esOS ? "#4338CA" : "#1a6b6b";
            const accentBg = esOS ? "#EEF2FF" : "#e0f4f4";
            return (
              <div key={p.id} style={{ background:"#fff", border:"1.5px solid #F0F0F0", borderRadius:12, padding:"16px 18px" }}>
                <div style={{ display:"flex", gap:12, marginBottom:10 }}>
                  <div style={{ width:44, height:44, borderRadius:"50%", background:accentBg, display:"flex", alignItems:"center", justifyContent:"center", fontWeight:700, fontSize:16, color:accentColor, flexShrink:0 }}>
                    {esOS ? "🏥" : p.nombre.split(" ").filter(w=>w.length>1).map(w=>w[0]).slice(0,2).join("").toUpperCase()}
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontWeight:700, fontSize:15 }}>{p.nombre}</div>
                    <div style={{ fontSize:13, color:"#888" }}>{p.especialidad||"—"}</div>
                    {p.institucion && <div style={{ fontSize:12, color:"#aaa" }}>{p.institucion}</div>}
                  </div>
                </div>

                {!esOS && derivaciones>0 && (
                  <div onClick={()=>setVerDerivados(verDerivados===p.id?null:p.id)}
                    style={{ background:"#D1FAE5", borderRadius:8, padding:"5px 10px", fontSize:12, fontWeight:700, color:"#065F46", marginBottom:8, display:"inline-block", cursor:"pointer" }}>
                    👥 {derivaciones} paciente{derivaciones!==1?"s":""} derivado{derivaciones!==1?"s":""} {verDerivados===p.id?"▲":"▼"}
                  </div>
                )}
                {verDerivados===p.id && (
                  <div style={{ background:"#F0FDF4", border:"1px solid #BBF7D0", borderRadius:8, padding:"8px 10px", marginBottom:8 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:"#065F46", marginBottom:6, textTransform:"uppercase" }}>Pacientes derivados</div>
                    {pacientesPorProf(p.nombre).map(pac=>(
                      <div key={pac.id} style={{ display:"flex", justifyContent:"space-between", background:"#fff", borderRadius:6, padding:"5px 8px", marginBottom:4, fontSize:12 }}>
                        <div>
                          <div style={{ fontWeight:600 }}>{pac.apellido}, {pac.nombre}</div>
                          <div style={{ color:"#888", fontSize:11 }}>{pac.obraSocial||pac.obra_social||"Particular"}</div>
                        </div>
                        {pac.telefono && <span style={{ color:"#1a6b6b", fontSize:11 }}>📞{pac.telefono}</span>}
                      </div>
                    ))}
                  </div>
                )}

                {p.telefono && <div style={{ fontSize:13, color:"#666", marginBottom:3, display:"flex", alignItems:"center" }}>📞 {p.telefono} <CopyButton text={p.telefono} label="teléfono" /></div>}
                {p.email && <div style={{ fontSize:13, color:"#666", marginBottom:3, display:"flex", alignItems:"center" }}>✉️ {p.email} <CopyButton text={p.email} label="email" /></div>}
                {p.alias_cbu && <div style={{ fontSize:12, color:"#888", marginBottom:3 }}>🏦 {p.alias_cbu}</div>}
                {p.localidad && <div style={{ fontSize:12, color:"#aaa", marginBottom:8 }}>📍 {p.localidad}</div>}
                {ultSeg && <div style={{ background:"#F8FAFC", borderRadius:8, padding:"6px 10px", fontSize:12, color:"#555", marginBottom:8 }}><span style={{ fontWeight:600 }}>Último contacto:</span> {formatFecha(ultSeg.fecha)} · {ultSeg.tipo}</div>}

                <div style={{ display:"flex", gap:6, marginTop:8 }}>
                  <button onClick={()=>setVerSeg(p.id)} style={{ ...btnPrimary, padding:"6px 12px", fontSize:12, flex:1, background: esOS ? "linear-gradient(135deg,#4338CA,#3730A3)" : "linear-gradient(135deg,#1a6b6b,#145555)" }}>Seguimiento ({(p.seguimiento||[]).length})</button>
                  <button onClick={()=>abrirEditar(p)} style={{ ...btnSecondary, padding:"6px 12px", fontSize:12 }}>✎</button>
                  <button onClick={()=>{ if(window.confirm("¿Eliminar?")) eliminar(p.id); }} style={{ background:"#FEE2E2", color:"#991B1B", border:"none", borderRadius:8, padding:"6px 10px", fontSize:12, cursor:"pointer" }}>✕</button>
                </div>
              </div>
            );
          })}
        </div>
      }

      {/* Modal nuevo/editar */}
      {modal && (
        <Modal title={modal==="nuevo" ? `Nuevo ${subTab==="obras_sociales"?"OS/Entidad":"profesional"}` : "Editar"} onClose={()=>setModal(null)}>
          {subTab==="obras_sociales" || form.tipo==="obra_social" ? (
            <>
              <Field label="Nombre de la OS / Entidad *"><input style={inputStyle} value={form.nombre} onChange={e=>setForm(f=>({...f,nombre:e.target.value}))} placeholder="Ej: PAMI, OSDE, IOMA..." /></Field>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <Field label="Teléfono"><input style={inputStyle} value={form.telefono} onChange={e=>setForm(f=>({...f,telefono:e.target.value}))} /></Field>
                <Field label="Email"><input style={inputStyle} value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} /></Field>
                <Field label="Localidad"><input style={inputStyle} value={form.localidad} onChange={e=>setForm(f=>({...f,localidad:e.target.value}))} /></Field>
              </div>
              <Field label="Alias / CBU"><input style={inputStyle} value={form.alias_cbu||""} onChange={e=>setForm(f=>({...f,alias_cbu:e.target.value}))} placeholder="Alias o CBU para transferencias" /></Field>
              <Field label="Notas"><textarea style={{...inputStyle,resize:"vertical",minHeight:60}} value={form.notas} onChange={e=>setForm(f=>({...f,notas:e.target.value}))} /></Field>
            </>
          ) : (
            <>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <Field label="Nombre completo *"><input style={inputStyle} value={form.nombre} onChange={e=>setForm(f=>({...f,nombre:e.target.value}))} placeholder="Dr. Juan Pérez" /></Field>
                <Field label="Especialidad">
                  <select style={selectStyle} value={form.especialidad} onChange={e=>setForm(f=>({...f,especialidad:e.target.value}))}>
                    <option value="">— Seleccionar —</option>
                    {ESPECIALIDADES.map(e=><option key={e}>{e}</option>)}
                  </select>
                </Field>
                <Field label="Institución"><input style={inputStyle} value={form.institucion} onChange={e=>setForm(f=>({...f,institucion:e.target.value}))} /></Field>
                <Field label="Localidad"><input style={inputStyle} value={form.localidad} onChange={e=>setForm(f=>({...f,localidad:e.target.value}))} /></Field>
                <Field label="Teléfono"><input style={inputStyle} value={form.telefono} onChange={e=>setForm(f=>({...f,telefono:e.target.value}))} /></Field>
                <Field label="Email"><input type="email" style={inputStyle} value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} /></Field>
              </div>
              <Field label="Alias / CBU"><input style={inputStyle} value={form.alias_cbu||""} onChange={e=>setForm(f=>({...f,alias_cbu:e.target.value}))} /></Field>
              <Field label="Notas"><textarea style={{...inputStyle,resize:"vertical",minHeight:60}} value={form.notas} onChange={e=>setForm(f=>({...f,notas:e.target.value}))} /></Field>
            </>
          )}
          <div style={{ display:"flex", gap:10, justifyContent:"flex-end", marginTop:6 }}>
            <button onClick={()=>setModal(null)} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving?"Guardando...":"Guardar"}</button>
          </div>
        </Modal>
      )}

      {/* Modal seguimiento */}
      {verSeg && profActual && (
        <Modal title={`Seguimiento · ${profActual.nombre}`} onClose={()=>{ setVerSeg(null); cancelarEdicionContacto(); }}>
          <div style={{ background:"#F8FAFC", borderRadius:10, padding:"12px 16px", marginBottom:16, fontSize:13 }}>
            <div style={{ fontWeight:700, fontSize:15, marginBottom:4 }}>{profActual.nombre}</div>
            <div style={{ color:"#888" }}>{profActual.especialidad}{profActual.institucion?` · ${profActual.institucion}`:""}</div>
            {profActual.telefono && <div style={{ display:"flex", alignItems:"center", marginTop:4 }}>📞 {profActual.telefono} <CopyButton text={profActual.telefono} label="teléfono" /></div>}
            {!profActual.tipo || profActual.tipo==="profesional" ? (() => { const d=derivCount(profActual.nombre); return d>0 ? <div style={{ marginTop:6, background:"#D1FAE5", borderRadius:6, padding:"3px 10px", fontSize:12, fontWeight:700, color:"#065F46", display:"inline-block" }}>👥 {d} paciente{d!==1?"s":""} derivado{d!==1?"s":""}</div> : null; })() : null}
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
            <span style={{ fontWeight:700, fontSize:15 }}>Historial de contactos</span>
            <button onClick={()=>{ setSegEditId(null); setSegForm({ fecha:today(), tipo:"Visita", descripcion:"", proxContacto:"" }); setSegModal(true); }} style={{...btnPrimary,padding:"6px 14px",fontSize:13}}>+ Agregar</button>
          </div>
          {(profActual.seguimiento||[]).length===0
            ? <div style={{ textAlign:"center", color:"#aaa", padding:20 }}>Sin contactos registrados</div>
            : <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              {[...(profActual.seguimiento||[])].reverse().map(s=>{
                const tc = TIPO_COLOR_SEG[s.tipo]||TIPO_COLOR_SEG["Otro"];
                return (
                  <div key={s.id} style={{ background:tc.bg, border: segEditId===s.id ? `1px solid ${tc.c}` : `1px solid ${tc.c}22`, borderRadius:10, padding:"10px 14px" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4, gap:8 }}>
                      <span style={{ fontSize:13, fontWeight:700, color:tc.c }}>{s.tipo}</span>
                      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <span style={{ fontSize:12, color:"#888" }}>{formatFecha(s.fecha)}</span>
                        <button onClick={()=>editarContacto(s)} title="Editar" style={{ background:"none", border:"none", cursor:"pointer", fontSize:12, color:tc.c, padding:0 }}>✎</button>
                      </div>
                    </div>
                    <p style={{ margin:0, fontSize:14 }}>{s.descripcion}</p>
                    {s.proxContacto && <div style={{ fontSize:12, color:"#888", marginTop:4 }}>📅 Próximo: {formatFecha(s.proxContacto)}</div>}
                  </div>
                );
              })}
            </div>
          }
          {segModal && (
            <div style={{ marginTop:16, background:"#F8FAFC", borderRadius:10, padding:16 }}>
              <h4 style={{ margin:"0 0 12px", fontSize:14 }}>{segEditId ? "Editar contacto" : "Nuevo contacto"}</h4>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <Field label="Fecha"><input type="date" style={inputStyle} value={segForm.fecha} onChange={e=>setSegForm(f=>({...f,fecha:e.target.value}))} /></Field>
                <Field label="Tipo">
                  <select style={selectStyle} value={segForm.tipo} onChange={e=>setSegForm(f=>({...f,tipo:e.target.value}))}>
                    {TIPOS_SEGUIMIENTO_PROF.map(t=><option key={t}>{t}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Descripción *"><textarea style={{...inputStyle,resize:"vertical",minHeight:70}} value={segForm.descripcion} onChange={e=>setSegForm(f=>({...f,descripcion:e.target.value}))} /></Field>
              <Field label="Próximo contacto"><input type="date" style={inputStyle} value={segForm.proxContacto} onChange={e=>setSegForm(f=>({...f,proxContacto:e.target.value}))} /></Field>
              <div style={{ display:"flex", gap:10, justifyContent:"flex-end" }}>
                <button onClick={cancelarEdicionContacto} style={btnSecondary}>Cancelar</button>
                <button onClick={guardarSeguimiento} style={btnPrimary}>{segEditId ? "Guardar cambios" : "Guardar"}</button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}



// ─── BLOQUEO DE AGENDA ────────────────────────────────────────────────────────
function ModalBloqueo({ onClose, db, fechaInicial }) {
  const [form, setForm] = useState({
    profesional: "ambas",
    fechaDesde: fechaInicial || today(),
    fechaHasta: fechaInicial || today(),
    horaDesde: "08:00",
    horaHasta: "18:00",
    motivo: "Licencia",
    repeticion: "ninguna",       // ninguna | diaria | semanal | mensual
    diasSemana: [],               // para repeticion semanal: [0,1,2,3,4,5,6] lun=0
    cantRepeticiones: 4,          // cuántas veces repetir
  });
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState([]);

  const DIAS_LABELS = ["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];

  function generarFechas() {
    const fechas = [];
    const desde = new Date(form.fechaDesde + "T12:00:00");
    const hasta = new Date(form.fechaHasta + "T12:00:00");

    if (form.repeticion === "ninguna") {
      let d = new Date(desde);
      while (d <= hasta) {
        fechas.push(d.toISOString().split("T")[0]);
        d.setDate(d.getDate() + 1);
      }
    } else if (form.repeticion === "diaria") {
      let d = new Date(desde);
      for (let i = 0; i < form.cantRepeticiones; i++) {
        fechas.push(d.toISOString().split("T")[0]);
        d.setDate(d.getDate() + 1);
      }
    } else if (form.repeticion === "semanal") {
      const diasSel = form.diasSemana.length > 0 ? form.diasSemana : [desde.getDay() === 0 ? 6 : desde.getDay() - 1];
      let semana = 0;
      let d = new Date(desde);
      // go to start of week
      while (semana < form.cantRepeticiones) {
        const dayOfWeek = d.getDay() === 0 ? 6 : d.getDay() - 1;
        if (diasSel.includes(dayOfWeek)) {
          fechas.push(d.toISOString().split("T")[0]);
        }
        d.setDate(d.getDate() + 1);
        if (d.getDay() === 1) semana++; // new week on monday
      }
    } else if (form.repeticion === "mensual") {
      let d = new Date(desde);
      for (let i = 0; i < form.cantRepeticiones; i++) {
        fechas.push(d.toISOString().split("T")[0]);
        d.setMonth(d.getMonth() + 1);
      }
    }
    return [...new Set(fechas)].sort();
  }

  useEffect(() => {
    setPreview(generarFechas().slice(0, 10));
  }, [form.fechaDesde, form.fechaHasta, form.repeticion, form.cantRepeticiones, form.diasSemana.join(",")]);

  async function guardar() {
    if (!form.fechaDesde) return alert("Completá la fecha de inicio.");
    setSaving(true);
    try {
      const profs = form.profesional === "ambas"
        ? PROFESIONALES.map(p => p.key)
        : [form.profesional];

      const fechas = generarFechas();
      const serieId = form.repeticion !== "ninguna" ? `serie-${Date.now()}` : null;
      const promises = [];
      for (const fecha of fechas) {
        for (const prof of profs) {
          promises.push(db.agregarTurno({
            fecha,
            hora: form.horaDesde,
            hora_fin: form.horaHasta,
            motivo: `🔒 BLOQUEADO: ${form.motivo}`,
            profesional: prof,
            estado: "bloqueado",
            notas: serieId ? `serie:${serieId}` : `Bloqueo de agenda`,
          }));
        }
      }
      await Promise.all(promises);
      onClose();
    } finally { setSaving(false); }
  }

  const totalDias = generarFechas().length;

  return (
    <Modal title="🔒 Bloquear agenda" onClose={onClose}>
      <Field label="Profesional">
        <select style={selectStyle} value={form.profesional} onChange={e => setForm(f => ({ ...f, profesional: e.target.value }))}>
          {PROFESIONALES.map(p => <option key={p.key} value={p.key}>{p.key}</option>)}
          <option value="ambas">Todas las profesionales</option>
        </select>
      </Field>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Field label="Hora inicio"><input type="time" style={inputStyle} value={form.horaDesde} onChange={e => setForm(f => ({ ...f, horaDesde: e.target.value }))} /></Field>
        <Field label="Hora fin"><input type="time" style={inputStyle} value={form.horaHasta} onChange={e => setForm(f => ({ ...f, horaHasta: e.target.value }))} /></Field>
      </div>

      <Field label="Motivo">
        <select style={selectStyle} value={form.motivo} onChange={e => setForm(f => ({ ...f, motivo: e.target.value }))}>
          <option>Licencia</option>
          <option>Feriado</option>
          <option>Capacitación</option>
          <option>Congreso</option>
          <option>Otro</option>
        </select>
      </Field>

      {/* Repetición */}
      <Field label="Repetición">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[["ninguna","Una vez"],["diaria","Diaria"],["semanal","Semanal"],["mensual","Mensual"]].map(([v, l]) => (
            <button type="button" key={v} onClick={() => setForm(f => ({ ...f, repeticion: v }))} style={{
              background: form.repeticion === v ? "#1a1a2e" : "#F3F4F6",
              color: form.repeticion === v ? "#fff" : "#374151",
              border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer"
            }}>{l}</button>
          ))}
        </div>
      </Field>

      {/* Una vez o diaria: mostrar rango de fechas */}
      {(form.repeticion === "ninguna" || form.repeticion === "diaria") && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Field label="Desde"><input type="date" style={inputStyle} value={form.fechaDesde} onChange={e => setForm(f => ({ ...f, fechaDesde: e.target.value, fechaHasta: e.target.value > f.fechaHasta ? e.target.value : f.fechaHasta }))} /></Field>
          {form.repeticion === "ninguna"
            ? <Field label="Hasta"><input type="date" style={inputStyle} value={form.fechaHasta} onChange={e => setForm(f => ({ ...f, fechaHasta: e.target.value }))} /></Field>
            : <Field label="Cantidad de días"><input type="number" min={1} max={365} style={inputStyle} value={form.cantRepeticiones} onChange={e => setForm(f => ({ ...f, cantRepeticiones: parseInt(e.target.value)||1 }))} /></Field>
          }
        </div>
      )}

      {/* Semanal: elegir días de la semana */}
      {form.repeticion === "semanal" && (
        <>
          <Field label="Fecha de inicio"><input type="date" style={inputStyle} value={form.fechaDesde} onChange={e => setForm(f => ({ ...f, fechaDesde: e.target.value }))} /></Field>
          <Field label="Días de la semana">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {DIAS_LABELS.map((d, i) => (
                <button type="button" key={i} onClick={() => {
                  const ya = form.diasSemana.includes(i);
                  setForm(f => ({ ...f, diasSemana: ya ? f.diasSemana.filter(x => x !== i) : [...f.diasSemana, i] }));
                }} style={{
                  background: form.diasSemana.includes(i) ? "#DC2626" : "#F3F4F6",
                  color: form.diasSemana.includes(i) ? "#fff" : "#374151",
                  border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer"
                }}>{d}</button>
              ))}
            </div>
          </Field>
          <Field label="Cantidad de semanas"><input type="number" min={1} max={52} style={inputStyle} value={form.cantRepeticiones} onChange={e => setForm(f => ({ ...f, cantRepeticiones: parseInt(e.target.value)||1 }))} /></Field>
        </>
      )}

      {/* Mensual */}
      {form.repeticion === "mensual" && (
        <>
          <Field label="Fecha de inicio"><input type="date" style={inputStyle} value={form.fechaDesde} onChange={e => setForm(f => ({ ...f, fechaDesde: e.target.value }))} /></Field>
          <Field label="Cantidad de meses"><input type="number" min={1} max={24} style={inputStyle} value={form.cantRepeticiones} onChange={e => setForm(f => ({ ...f, cantRepeticiones: parseInt(e.target.value)||1 }))} /></Field>
        </>
      )}

      {/* Preview */}
      {preview.length > 0 && (
        <div style={{ background: "#1f2937", borderRadius: 10, padding: "12px 14px", marginTop: 4 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#FCA5A5", marginBottom: 8 }}>
            🔒 Vista previa — {totalDias} día{totalDias !== 1 ? "s" : ""} a bloquear
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {preview.map(f => (
              <span key={f} style={{ background: "#374151", color: "#FCA5A5", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600 }}>{formatFecha(f)}</span>
            ))}
            {totalDias > 10 && <span style={{ color: "#9CA3AF", fontSize: 11 }}>...y {totalDias - 10} más</span>}
          </div>
        </div>
      )}

      <div style={{ background: "#FEF3C7", border: "1.5px solid #FDE68A", borderRadius: 8, padding: "10px 14px", fontSize: 13, color: "#92400E", margin: "12px 0 8px" }}>
        ⚠️ Se crearán <strong>{totalDias}</strong> bloqueo{totalDias !== 1 ? "s" : ""} en total.
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        <button onClick={onClose} style={btnSecondary}>Cancelar</button>
        <button onClick={guardar} disabled={saving} style={{ ...btnPrimary, background: "linear-gradient(135deg,#991B1B,#DC2626)" }}>
          {saving ? "Bloqueando..." : `🔒 Bloquear ${totalDias} día${totalDias !== 1 ? "s" : ""}`}
        </button>
      </div>
    </Modal>
  );
}


// ─── LOGIN ────────────────────────────────────────────────────────────────────
const USUARIOS = [
  { nombre: "Cecilia Miatello",  pass: "Ceci2025",   rol: "profesional", color: "#1a6b6b", bg: "#e0f4f4", inicial: "CM" },
  { nombre: "Graciela Valles",   pass: "Gra2025",    rol: "profesional", color: "#4338CA", bg: "#EEF2FF", inicial: "GV" },
  { nombre: "Analía Paloma",     pass: "Ana2025",    rol: "profesional", color: "#B45309", bg: "#FEF3C7", inicial: "AP" },
  { nombre: "Ayudante",          pass: "Sonara2025", rol: "ayudante",    color: "#6B7280", bg: "#F3F4F6", inicial: "AY" },
  // tabs: si está definido, el usuario SOLO ve esas pestañas (acceso restringido)
  { nombre: "Carolina",          pass: "caro2026",   rol: "ayudante",    color: "#BE185D", bg: "#FCE7F3", inicial: "CA", tabs: ["turnos", "pacientes", "profesionales", "compras", "disponibilidad"] },
];

function LoginScreen({ onLogin }) {
  const [usuario, setUsuario] = useState("");
  const [pass, setPass] = useState("");
  const [error, setError] = useState(false);
  const [mostrar, setMostrar] = useState(false);

  function intentar() {
    const u = USUARIOS.find(u => u.nombre === usuario && u.pass === pass);
    if (u) {
      sessionStorage.setItem("sonara_auth", "1");
      sessionStorage.setItem("sonara_usuario", JSON.stringify(u));
      onLogin(u);
    } else {
      setError(true);
      setPass("");
      setTimeout(() => setError(false), 2500);
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(135deg, #e0f4f4 0%, #f0f9f0 100%)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Segoe UI', system-ui, sans-serif" }}>
      <div style={{ background: "#fff", borderRadius: 20, padding: "40px 36px", width: "100%", maxWidth: 400, boxShadow: "0 20px 60px rgba(26,107,107,0.15)", textAlign: "center" }}>
        <img src="/logo-sonara.png" alt="Sonara Audiología" style={{ height: 70, objectFit: "contain", marginBottom: 24 }} />
        <div style={{ fontSize: 15, color: "#1a6b6b", fontWeight: 600, marginBottom: 28, opacity: 0.7 }}>Sistema de Gestión</div>

        <div style={{ marginBottom: 14, textAlign: "left" }}>
          <label style={{ fontSize: 13, fontWeight: 600, color: "#555", display: "block", marginBottom: 6 }}>Usuario</label>
          <select value={usuario} onChange={e => setUsuario(e.target.value)}
            style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `2px solid ${error ? "#DC2626" : "#E5E7EB"}`, fontSize: 14, outline: "none", background: "#FAFAFA", boxSizing: "border-box" }}>
            <option value="">— Seleccioná tu usuario —</option>
            {USUARIOS.map(u => <option key={u.nombre} value={u.nombre}>{u.nombre}</option>)}
          </select>
        </div>

        <div style={{ marginBottom: 20, textAlign: "left" }}>
          <label style={{ fontSize: 13, fontWeight: 600, color: "#555", display: "block", marginBottom: 6 }}>Contraseña</label>
          <div style={{ position: "relative" }}>
            <input
              type={mostrar ? "text" : "password"}
              value={pass}
              onChange={e => setPass(e.target.value)}
              onKeyDown={e => e.key === "Enter" && intentar()}
              placeholder="Ingresá tu contraseña"
              style={{ width: "100%", padding: "12px 44px 12px 14px", borderRadius: 10, border: `2px solid ${error ? "#DC2626" : "#E5E7EB"}`, fontSize: 15, outline: "none", boxSizing: "border-box", background: error ? "#FEF2F2" : "#FAFAFA" }}
            />
            <button type="button" onClick={() => setMostrar(!mostrar)}
              style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "#888" }}>
              {mostrar ? "🙈" : "👁️"}
            </button>
          </div>
          {error && <div style={{ color: "#DC2626", fontSize: 12, marginTop: 6, fontWeight: 600 }}>Usuario o contraseña incorrectos</div>}
        </div>

        <button onClick={intentar} style={{ width: "100%", background: "linear-gradient(135deg, #1a6b6b, #145555)", color: "#fff", border: "none", borderRadius: 10, padding: "13px", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
          Ingresar →
        </button>
      </div>
    </div>
  );
}


// ─── FERIADOS ARGENTINA ────────────────────────────────────────────────────────
function getFeriadosArgentina(anio, ajustes = []) {
  // Feriados fijos
  const fijos = [
    `${anio}-01-01`, // Año nuevo
    `${anio}-02-24`, // Carnaval (aprox)
    `${anio}-02-25`, // Carnaval (aprox)
    `${anio}-03-24`, // Día de la memoria
    `${anio}-04-02`, // Malvinas
    `${anio}-05-01`, // Día del trabajador
    `${anio}-05-25`, // Revolución de Mayo
    `${anio}-06-20`, // Paso a la Inmortalidad del Gral. Belgrano
    `${anio}-07-09`, // Independencia
    `${anio}-08-17`, // Paso a la Inmortalidad del Gral. San Martín
    `${anio}-10-12`, // Día del Respeto a la Diversidad
    `${anio}-11-20`, // Día de la Soberanía Nacional
    `${anio}-12-08`, // Inmaculada Concepción
    `${anio}-12-25`, // Navidad
  ];
  // Semana Santa (cálculo aproximado)
  const easter = calcEaster(anio);
  fijos.push(addDays(easter, -2)); // Viernes Santo
  fijos.push(addDays(easter, -1)); // Sábado Santo
  if (!ajustes || ajustes.length === 0) return fijos;
  // Ajustes manuales (tabla feriados_ajustes): activo=false quita un feriado, activo=true agrega uno
  const quitados = new Set(ajustes.filter(a => !a.activo).map(a => a.fecha));
  const agregados = ajustes.filter(a => a.activo && a.fecha.startsWith(`${anio}-`)).map(a => a.fecha);
  return [...new Set([...fijos.filter(f => !quitados.has(f)), ...agregados])].sort();
}

// Ajustes manuales de feriados, compartidos por toda la clínica (Supabase: feriados_ajustes)
function useFeriadosAjustes() {
  const [ajustes, setAjustes] = useState([]);
  const [cargado, setCargado] = useState(false);

  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-feriados-" + Math.random().toString(36).slice(2,6))
      .on("postgres_changes", { event: "*", schema: "public", table: "feriados_ajustes" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  async function cargar() {
    const { data, error } = await supabase.from("feriados_ajustes").select("*");
    if (error) console.error("Error cargando ajustes de feriados:", error);
    else setAjustes((data || []).map(r => ({ fecha: String(r.fecha).slice(0, 10), activo: !!r.activo })));
    setCargado(true);
  }

  // esFeriado=true → la fecha queda como feriado; false → se atiende normalmente
  async function setFeriado(fecha, esFeriado) {
    const esBase = getFeriadosArgentina(Number(fecha.slice(0, 4))).includes(fecha);
    const { error } = esFeriado === esBase
      ? await supabase.from("feriados_ajustes").delete().eq("fecha", fecha)
      : await supabase.from("feriados_ajustes").upsert({ fecha, activo: esFeriado }, { onConflict: "fecha" });
    if (error) { alert("❌ No se pudo guardar el cambio de feriado: " + error.message); return false; }
    await cargar();
    return true;
  }

  return { ajustes, cargado, setFeriado };
}

function calcEaster(year) {
  const a = year % 19, b = Math.floor(year/100), c = year % 100;
  const d = Math.floor(b/4), e = b % 4, f = Math.floor((b+8)/25);
  const g = Math.floor((b-f+1)/3), h = (19*a+b-d-g+15) % 30;
  const i = Math.floor(c/4), k = c % 4;
  const l = (32+2*e+2*i-h-k) % 7;
  const m = Math.floor((a+11*h+22*l)/451);
  const month = Math.floor((h+l-7*m+114)/31);
  const day = ((h+l-7*m+114) % 31) + 1;
  return `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
}

const DIAS_SEMANA = ["Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

function useDisponibilidad() {
  const [disps, setDisps] = useState([]);

  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-disponibilidad-" + Math.random().toString(36).slice(2,6))
      .on("postgres_changes", { event: "*", schema: "public", table: "disponibilidad" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);

  async function cargar() {
    const { data } = await supabase.from("disponibilidad").select("*");
    if (data) setDisps(data);
  }

  async function guardar(prof, mes, anio, dias_horarios) {
    const existing = disps.find(d => d.profesional === prof && d.mes === mes && d.anio === anio);
    if (existing) {
      await supabase.from("disponibilidad").update({ dias_horarios }).eq("id", existing.id);
    } else {
      await supabase.from("disponibilidad").insert({ profesional: prof, mes, anio, dias_horarios });
    }
    cargar();
  }

  function getDisp(prof, mes, anio) {
    const d = disps.find(d => d.profesional === prof && d.mes === mes && d.anio === anio);
    return d?.dias_horarios || [];
  }

  return { disps, guardar, getDisp };
}

function Disponibilidad({ usuario }) {
  const hoy = new Date();
  const [mesActual, setMesActual] = useState(hoy.getMonth() + 1);
  const [anioActual, setAnioActual] = useState(hoy.getFullYear());
  const [profSelec, setProfSelec] = useState("Lic. Cecilia Miatello");
  const { guardar, getDisp } = useDisponibilidad();
  const { ajustes: feriadosAjustes, setFeriado } = useFeriadosAjustes();
  const [nuevoFeriado, setNuevoFeriado] = useState("");
  const [saving, setSaving] = useState(false);
  const [diaSeleccionado, setDiaSeleccionado] = useState(null); // { fecha, d, dispDia }
  const [excepcionForm, setExcepcionForm] = useState({ activo: true, franjas: [{ horaDesde: "08:00", horaHasta: "18:00" }] });

  const PROFS_DISP = PROFESIONALES;

  const diasHorarios = getDisp(profSelec, mesActual, anioActual);

  function getDiaDisp(diaSemana) {
    return diasHorarios.find(d => d.dia === diaSemana) || { dia: diaSemana, activo: false, horaDesde: "08:00", horaHasta: "18:00", pausas: [] };
  }

  function updateDia(diaSemana, cambios) {
    const actual = getDiaDisp(diaSemana);
    const nuevos = diasHorarios.filter(d => d.dia !== diaSemana);
    const nuevo = { ...actual, ...cambios };
    guardarLocal([...nuevos, nuevo]);
  }

  const [localDisp, setLocalDisp] = useState(null);
  const dispActual = localDisp !== null ? localDisp : diasHorarios;

  function getDiaDispLocal(diaSemana) {
    return (dispActual || []).find(d => d.dia === diaSemana) || { dia: diaSemana, activo: false, horaDesde: "08:00", horaHasta: "18:00" };
  }

  function updateDiaLocal(diaSemana, cambios) {
    const actual = getDiaDispLocal(diaSemana);
    const nuevos = (dispActual || []).filter(d => d.dia !== diaSemana);
    setLocalDisp([...nuevos, { ...actual, ...cambios }]);
  }

  function guardarLocal(lista) { setLocalDisp(lista); }

  useEffect(() => { setLocalDisp(null); }, [mesActual, anioActual, profSelec]);

  async function guardarDisp() {
    setSaving(true);
    try {
      await guardar(profSelec, mesActual, anioActual, dispActual || []);
      setLocalDisp(null);
      alert("✅ Disponibilidad guardada correctamente.");
    } finally { setSaving(false); }
  }

  // Generar días del mes para vista previa
  function getDiasDelMes() {
    const dias = [];
    const ultimoDia = new Date(anioActual, mesActual, 0);
    const feriadosAnio = getFeriadosArgentina(anioActual, feriadosAjustes);

    for (let d = 1; d <= ultimoDia.getDate(); d++) {
      const fecha = new Date(anioActual, mesActual - 1, d);
      const diaSemana = fecha.getDay();
      const diasSemanaIdx = diaSemana === 0 ? 6 : diaSemana - 1;
      const fechaStr = `${anioActual}-${String(mesActual).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
      const esFeriado = feriadosAnio.includes(fechaStr);
      const esDomingo = diaSemana === 0;
      // Check for date-specific exception first
      const excepcion = (dispActual || []).find(x => x.fecha === fechaStr);
      const dispDia = excepcion || getDiaDispLocal(DIAS_SEMANA[diasSemanaIdx]);
      dias.push({ d, fecha: fechaStr, diaSemana, diasSemanaIdx, esFeriado, esDomingo, dispDia, tieneExcepcion: !!excepcion });
    }
    return dias;
  }

  const diasMes = getDiasDelMes();
  const feriados = getFeriadosArgentina(anioActual, feriadosAjustes);
  const prof = PROFS_DISP.find(p => p.key === profSelec);

  async function habilitarFeriado(fecha) {
    if (!window.confirm(`¿Habilitar el ${formatFecha(fecha)} como día de atención?\n\nDeja de ser feriado para toda la clínica y se quitan los bloqueos automáticos de la agenda.`)) return;
    await setFeriado(fecha, false);
  }
  async function marcarFeriado(fecha) {
    if (!fecha) return;
    if (!window.confirm(`¿Marcar el ${formatFecha(fecha)} como feriado?\n\nSe bloquea la agenda de todas las profesionales ese día.`)) return;
    if (await setFeriado(fecha, true)) { setDiaSeleccionado(null); setNuevoFeriado(""); }
  }

  return (
    <div>
      <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e", marginBottom: 20 }}>📅 Disponibilidad de agenda</div>

      {/* Selector profesional */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {PROFS_DISP.map(p => (
          <button key={p.key} type="button" onClick={() => setProfSelec(p.key)} style={{
            background: profSelec === p.key ? p.bg : "#F3F4F6",
            color: profSelec === p.key ? p.color : "#6B7280",
            border: profSelec === p.key ? `2px solid ${p.color}` : "2px solid #E5E7EB",
            borderRadius: 10, padding: "8px 18px", fontSize: 14, fontWeight: 700, cursor: "pointer"
          }}>{p.label}</button>
        ))}
      </div>

      {/* Selector mes/año */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 20 }}>
        <button type="button" onClick={() => { if (mesActual === 1) { setMesActual(12); setAnioActual(a => a-1); } else setMesActual(m => m-1); }}
          style={{ ...btnSecondary, padding: "6px 12px" }}>‹</button>
        <span style={{ fontSize: 16, fontWeight: 700, minWidth: 160, textAlign: "center" }}>{MESES[mesActual-1]} {anioActual}</span>
        <button type="button" onClick={() => { if (mesActual === 12) { setMesActual(1); setAnioActual(a => a+1); } else setMesActual(m => m+1); }}
          style={{ ...btnSecondary, padding: "6px 12px" }}>›</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
        {/* ── Configuración días ── */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: prof?.color, marginBottom: 12, textTransform: "uppercase", letterSpacing: 1 }}>
            Horarios disponibles — {MESES[mesActual-1]}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {DIAS_SEMANA.map(dia => {
              const d = getDiaDispLocal(dia);
              return (
                <div key={dia} style={{ background: d.activo ? prof?.bg : "#F8FAFC", border: `1.5px solid ${d.activo ? prof?.color + "44" : "#E5E7EB"}`, borderRadius: 10, padding: "10px 14px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: d.activo ? 10 : 0 }}>
                    <input type="checkbox" checked={d.activo || false} onChange={e => updateDiaLocal(dia, { activo: e.target.checked })}
                      style={{ width: 16, height: 16, cursor: "pointer", accentColor: prof?.color }} />
                    <span style={{ fontWeight: 700, fontSize: 14, color: d.activo ? prof?.color : "#888" }}>{dia}</span>
                    {!d.activo && <span style={{ fontSize: 12, color: "#aaa" }}>Sin atención</span>}
                  </div>
                  {d.activo && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginLeft: 26 }}>
                      <div>
                        <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Desde</label>
                        <input type="time" value={d.horaDesde || "08:00"} onChange={e => updateDiaLocal(dia, { horaDesde: e.target.value })}
                          style={{ ...inputStyle, fontSize: 13 }} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Hasta</label>
                        <input type="time" value={d.horaHasta || "18:00"} onChange={e => updateDiaLocal(dia, { horaHasta: e.target.value })}
                          style={{ ...inputStyle, fontSize: 13 }} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button onClick={guardarDisp} disabled={saving} style={{ ...btnPrimary, width: "100%", marginTop: 16, padding: "12px" }}>
            {saving ? "Guardando..." : `✅ Guardar disponibilidad de ${MESES[mesActual-1]}`}
          </button>
        </div>

        {/* ── Vista previa del mes ── */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#374151", marginBottom: 12, textTransform: "uppercase", letterSpacing: 1 }}>
            Vista previa del mes
          </div>
          {/* Leyenda */}
          <div style={{ display: "flex", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11 }}>
              <div style={{ width: 12, height: 12, borderRadius: 3, background: prof?.bg, border: `1.5px solid ${prof?.color}` }} />
              <span>Disponible</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11 }}>
              <div style={{ width: 12, height: 12, borderRadius: 3, background: "#FEE2E2", border: "1.5px solid #FECACA" }} />
              <span>Feriado</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11 }}>
              <div style={{ width: 12, height: 12, borderRadius: 3, background: "#F3F4F6", border: "1.5px solid #E5E7EB" }} />
              <span>Sin atención</span>
            </div>
          </div>

          {/* Grilla del mes */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3 }}>
            {["L","M","X","J","V","S","D"].map(d => (
              <div key={d} style={{ textAlign: "center", fontSize: 10, fontWeight: 700, color: "#888", padding: "4px 0" }}>{d}</div>
            ))}
            {/* Espacios vacíos hasta el primer día */}
            {Array.from({ length: diasMes[0]?.diasSemanaIdx === 6 ? 6 : diasMes[0]?.diasSemanaIdx || 0 }).map((_, i) => (
              <div key={"empty"+i} />
            ))}
            {diasMes.map(({ d, fecha, esFeriado, esDomingo, diasSemanaIdx, dispDia }) => {
              const tieneExcepcion = (dispActual || []).find(x => x.fecha === fecha);
              const dispEfectiva = tieneExcepcion || dispDia;
              const disponible = !esFeriado && !esDomingo && dispEfectiva?.activo;
              const seleccionado = diaSeleccionado?.fecha === fecha;
              return (
                <div key={d} title={esFeriado ? "Click para habilitar este feriado" : undefined} onClick={() => {
                  if (esDomingo) return;
                  if (esFeriado) { habilitarFeriado(fecha); return; }
                  if (seleccionado) { setDiaSeleccionado(null); return; }
                  setDiaSeleccionado({ fecha, d, dispDia: dispEfectiva });
                  setExcepcionForm({
                    activo: dispEfectiva?.activo ?? true,
                    franjas: franjasDeConf(dispEfectiva).map(fr => ({ horaDesde: fr.horaDesde || "08:00", horaHasta: fr.horaHasta || "18:00" }))
                  });
                }} style={{
                  textAlign: "center", padding: "5px 2px", borderRadius: 6, fontSize: 11, fontWeight: disponible ? 700 : 400,
                  background: seleccionado ? prof?.color : esFeriado ? "#FEE2E2" : esDomingo ? "#F9FAFB" : disponible ? prof?.bg : "#F3F4F6",
                  color: seleccionado ? "#fff" : esFeriado ? "#991B1B" : esDomingo ? "#ddd" : disponible ? prof?.color : "#aaa",
                  border: seleccionado ? `2px solid ${prof?.color}` : esFeriado ? "1px solid #FECACA" : disponible ? `1px solid ${prof?.color}33` : "1px solid transparent",
                  cursor: esDomingo ? "default" : "pointer",
                  position: "relative",
                }}>
                  {d}
                  {tieneExcepcion && !esFeriado && !esDomingo && (
                    <div style={{ position: "absolute", top: 1, right: 2, width: 5, height: 5, borderRadius: "50%", background: "#F59E0B" }} title="Excepción individual" />
                  )}
                  {esFeriado && <div style={{ fontSize: 7, color: seleccionado ? "#fff" : "#DC2626", lineHeight: 1 }}>fer.</div>}
                  {!esFeriado && !esDomingo && <div style={{ fontSize: 7, color: seleccionado ? "rgba(255,255,255,0.8)" : prof?.color, lineHeight: 1 }}>{disponible ? (dispEfectiva?.horaDesde?.slice(0,5) || "") : "—"}</div>}
                </div>
              );
            })}
          </div>

          {/* Panel excepción día seleccionado */}
          {diaSeleccionado && (
            <div style={{ marginTop: 14, background: "#FFFBEB", border: "1.5px solid #FCD34D", borderRadius: 10, padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#92400E" }}>
                  ✏️ Excepción para el {diaSeleccionado.d} de {MESES[mesActual-1]}
                </div>
                <button onClick={() => setDiaSeleccionado(null)} style={{ background: "none", border: "none", fontSize: 16, cursor: "pointer", color: "#aaa" }}>×</button>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                <input type="checkbox" checked={excepcionForm.activo} onChange={e => setExcepcionForm(f => ({ ...f, activo: e.target.checked }))}
                  style={{ width: 16, height: 16, cursor: "pointer", accentColor: prof?.color }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: excepcionForm.activo ? prof?.color : "#888" }}>
                  {excepcionForm.activo ? "Disponible este día" : "Sin atención este día"}
                </span>
              </div>
              {excepcionForm.activo && (
                <div style={{ marginBottom: 10 }}>
                  {excepcionForm.franjas.map((fr, fi) => (
                    <div key={fi} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 10, marginBottom: 8, alignItems: "end" }}>
                      <div>
                        <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Desde</label>
                        <input type="time" value={fr.horaDesde} onChange={e => setExcepcionForm(f => ({ ...f, franjas: f.franjas.map((x,i) => i === fi ? { ...x, horaDesde: e.target.value } : x) }))} style={{ ...inputStyle, fontSize: 13 }} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, color: "#555", display: "block", marginBottom: 3 }}>Hasta</label>
                        <input type="time" value={fr.horaHasta} onChange={e => setExcepcionForm(f => ({ ...f, franjas: f.franjas.map((x,i) => i === fi ? { ...x, horaHasta: e.target.value } : x) }))} style={{ ...inputStyle, fontSize: 13 }} />
                      </div>
                      {excepcionForm.franjas.length > 1 && (
                        <button type="button" onClick={() => setExcepcionForm(f => ({ ...f, franjas: f.franjas.filter((_,i) => i !== fi) }))}
                          style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 7, padding: "8px 10px", fontSize: 12, cursor: "pointer" }}>✕</button>
                      )}
                    </div>
                  ))}
                  {excepcionForm.franjas.length < 2 && (
                    <button type="button" onClick={() => setExcepcionForm(f => ({ ...f, franjas: [...f.franjas, { horaDesde: "08:00", horaHasta: "18:00" }] }))}
                      style={{ background: "none", border: `1.5px dashed ${prof?.color || "#888"}`, color: prof?.color, borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                      + Agregar segunda franja horaria
                    </button>
                  )}
                </div>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={async () => {
                  // Save exception as a date-specific entry (con una o dos franjas horarias)
                  const primera = excepcionForm.franjas[0] || { horaDesde: "08:00", horaHasta: "18:00" };
                  const nuevaExcepcion = {
                    fecha: diaSeleccionado.fecha,
                    activo: excepcionForm.activo,
                    franjas: excepcionForm.franjas,
                    horaDesde: primera.horaDesde,
                    horaHasta: primera.horaHasta,
                  };
                  const sinEstaFecha = (dispActual || []).filter(x => x.fecha !== diaSeleccionado.fecha);
                  const nuevaDisp = [...sinEstaFecha, nuevaExcepcion];
                  setLocalDisp(nuevaDisp);
                  await guardar(profSelec, mesActual, anioActual, nuevaDisp);
                  setDiaSeleccionado(null);
                  alert(`✅ Excepción guardada para el ${diaSeleccionado.d}/${mesActual}`);
                }} style={{ ...btnPrimary, flex: 1, background: "linear-gradient(135deg,#92400E,#D97706)" }}>
                  Guardar excepción
                </button>
                {(dispActual || []).find(x => x.fecha === diaSeleccionado.fecha) && (
                  <button onClick={async () => {
                    const sinEstaFecha = (dispActual || []).filter(x => x.fecha !== diaSeleccionado.fecha);
                    setLocalDisp(sinEstaFecha);
                    await guardar(profSelec, mesActual, anioActual, sinEstaFecha);
                    setDiaSeleccionado(null);
                    alert("✅ Excepción eliminada, vuelve al horario semanal.");
                  }} style={{ ...btnSecondary, fontSize: 12 }}>
                    Quitar excepción
                  </button>
                )}
              </div>
              <button type="button" onClick={() => marcarFeriado(diaSeleccionado.fecha)}
                style={{ marginTop: 8, background: "none", border: "none", color: "#DC2626", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: 0 }}>
                🗓️ Marcar este día como feriado
              </button>
            </div>
          )}

          {/* Leyenda excepciones */}
          <div style={{ marginTop: 10, fontSize: 11, color: "#888", display: "flex", alignItems: "center", gap: 6 }}>
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: "#F59E0B" }} />
            Punto naranja = excepción individual guardada para ese día
          </div>

          {/* Feriados del mes (editables) */}
          {(() => {
            const prefijo = `${anioActual}-${String(mesActual).padStart(2,"0")}`;
            const feriadosMes = feriados.filter(f => f.startsWith(prefijo));
            const habilitadosMes = getFeriadosArgentina(anioActual).filter(f => f.startsWith(prefijo) && !feriados.includes(f));
            return (
              <div style={{ marginTop: 14, background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 10, padding: "10px 14px" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#991B1B", marginBottom: 6 }}>🗓️ Feriados del mes</div>
                {feriadosMes.length === 0 && <div style={{ fontSize: 12, color: "#aaa" }}>Sin feriados este mes</div>}
                {feriadosMes.map(f => (
                  <div key={f} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, color: "#DC2626", marginBottom: 3 }}>
                    <span>• {formatFecha(f)}</span>
                    <button type="button" onClick={() => habilitarFeriado(f)}
                      style={{ background: "none", border: "none", color: "#991B1B", fontSize: 11, cursor: "pointer", textDecoration: "underline" }}>Habilitar</button>
                  </div>
                ))}
                {habilitadosMes.map(f => (
                  <div key={f} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, color: "#9CA3AF", marginBottom: 3 }}>
                    <span><s>{formatFecha(f)}</s> · se atiende</span>
                    <button type="button" onClick={() => marcarFeriado(f)}
                      style={{ background: "none", border: "none", color: "#991B1B", fontSize: 11, cursor: "pointer", textDecoration: "underline" }}>Restaurar</button>
                  </div>
                ))}
                <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                  <input type="date" value={nuevoFeriado} onChange={e => setNuevoFeriado(e.target.value)} style={{ ...inputStyle, fontSize: 12, padding: "4px 8px", flex: 1 }} />
                  <button type="button" disabled={!nuevoFeriado} onClick={() => marcarFeriado(nuevoFeriado)}
                    style={{ background: "#DC2626", color: "#fff", border: "none", borderRadius: 7, padding: "4px 10px", fontSize: 12, fontWeight: 700, cursor: nuevoFeriado ? "pointer" : "default", opacity: nuevoFeriado ? 1 : 0.5 }}>+ Agregar feriado</button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}


// ─── FECHAS ESPECIALES ────────────────────────────────────────────────────────
function useFechasEspeciales() {
  const [fechas, setFechas] = useState([]);
  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-fechas-" + Math.random().toString(36).slice(2,6))
      .on("postgres_changes", { event: "*", schema: "public", table: "fechas_especiales" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);
  async function cargar() {
    const { data } = await supabase.from("fechas_especiales").select("*").order("fecha_mes").order("fecha_dia");
    if (data) setFechas(data);
  }
  async function agregar(fe) {
    const { data: row } = await supabase.from("fechas_especiales").insert(fe).select().single();
    if (row) setFechas(f => [...f, row]);
  }
  async function actualizar(fe) {
    await supabase.from("fechas_especiales").update(fe).eq("id", fe.id);
    setFechas(f => f.map(x => x.id === fe.id ? fe : x));
  }
  async function eliminar(id) {
    await supabase.from("fechas_especiales").delete().eq("id", id);
    setFechas(f => f.filter(x => x.id !== id));
  }
  return { fechas, agregar, actualizar, eliminar };
}

const MESES_NOMBRES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
// Días predeterminados — solo se usan para inicializar si no hay datos
const DIAS_FESTIVOS_DEFAULT = [
  { nombre: "Día del Médico / Médica", dia: 3, mes: 12 },
  { nombre: "Día de la Fonoaudiología", dia: 1, mes: 3 },
  { nombre: "Día del Audiólogo", dia: 1, mes: 3 },
  { nombre: "Día Internacional de la Audición", dia: 3, mes: 3 },
  { nombre: "Día Mundial de la Salud", dia: 7, mes: 4 },
];

function FechasEspeciales({ usuario }) {
  const { fechas, agregar, actualizar, eliminar } = useFechasEspeciales();
  const [tab, setTab] = useState("cumpleanos");
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({ tipo: "cumpleaños", nombre: "", fecha_dia: "", fecha_mes: "", anio: "", descripcion: "", categoria: "profesional" });
  const [editId, setEditId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busqueda, setBusqueda] = useState("");

  const hoy = new Date();
  const diaHoy = hoy.getDate();
  const mesHoy = hoy.getMonth() + 1;

  function diasHastaCumple(dia, mes) {
    const anioActual = hoy.getFullYear();
    let cumple = new Date(anioActual, mes - 1, dia);
    if (cumple < hoy) cumple = new Date(anioActual + 1, mes - 1, dia);
    const diff = Math.ceil((cumple - hoy) / (1000 * 60 * 60 * 24));
    return diff;
  }

  function esHoy(dia, mes) { return dia === diaHoy && mes === mesHoy; }
  function esPróximo(dia, mes) { const d = diasHastaCumple(dia, mes); return d <= 7 && d > 0; }

  const cumpleanos = fechas
    .filter(f => f.tipo === "cumpleaños" && (busqueda === "" || f.nombre.toLowerCase().includes(busqueda.toLowerCase())))
    .sort((a, b) => diasHastaCumple(a.fecha_dia, a.fecha_mes) - diasHastaCumple(b.fecha_dia, b.fecha_mes));

  // Solo festivos de Supabase (todos editables)
  const diasFestivos = fechas
    .filter(f => f.tipo === "festivo")
    .sort((a, b) => a.fecha_mes !== b.fecha_mes ? a.fecha_mes - b.fecha_mes : a.fecha_dia - b.fecha_dia);

  // Helper to seed default festivos if none exist
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (!seeded && fechas.length === 0) return; // wait for load
    if (!seeded && diasFestivos.length === 0 && fechas !== null) {
      setSeeded(true);
      // Offer to seed defaults
    }
  }, [fechas, seeded]);

  async function guardar() {
    if (!form.nombre || !form.fecha_dia || !form.fecha_mes) return alert("Completá nombre y fecha.");
    setSaving(true);
    try {
      const payload = { ...form, fecha_dia: parseInt(form.fecha_dia), fecha_mes: parseInt(form.fecha_mes), anio: form.anio ? parseInt(form.anio) : null, creado_por: usuario?.nombre || "" };
      if (editId) { await actualizar({ ...payload, id: editId }); setEditId(null); }
      else await agregar(payload);
      setModal(false);
      setForm({ tipo: "cumpleaños", nombre: "", fecha_dia: "", fecha_mes: "", anio: "", descripcion: "", categoria: "profesional" });
    } finally { setSaving(false); }
  }

  function abrirEditar(fe) {
    setForm({ tipo: fe.tipo, nombre: fe.nombre, fecha_dia: fe.fecha_dia, fecha_mes: fe.fecha_mes, anio: fe.anio || "", descripcion: fe.descripcion || "", categoria: fe.categoria || "profesional" });
    setEditId(fe.id);
    setModal(true);
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e" }}>🎂 Fechas especiales</div>
        <button onClick={() => { setForm({ tipo: tab === "cumpleanos" ? "cumpleaños" : "festivo", nombre: "", fecha_dia: "", fecha_mes: "", anio: "", descripcion: "", categoria: "profesional" }); setEditId(null); setModal(true); }} style={btnPrimary}>+ Agregar</button>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: 4, background: "#F3F4F6", borderRadius: 10, padding: 4, marginBottom: 16, width: "fit-content" }}>
        {[["cumpleanos","🎂 Cumpleaños"],["festivos","🏥 Días especiales"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ background: tab === id ? "#1a6b6b" : "transparent", color: tab === id ? "#fff" : "#555", border: "none", borderRadius: 8, padding: "7px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{label}</button>
        ))}
      </div>

      {/* ── CUMPLEAÑOS ── */}
      {tab === "cumpleanos" && (
        <div>
          {/* Alertas hoy */}
          {cumpleanos.filter(f => esHoy(f.fecha_dia, f.fecha_mes)).length > 0 && (
            <div style={{ background: "linear-gradient(135deg, #FEF3C7, #FDE68A)", border: "2px solid #FCD34D", borderRadius: 12, padding: "12px 16px", marginBottom: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#92400E", marginBottom: 8 }}>🎉 ¡Hoy es el cumpleaños de!</div>
              {cumpleanos.filter(f => esHoy(f.fecha_dia, f.fecha_mes)).map(f => (
                <div key={f.id} style={{ fontWeight: 700, fontSize: 16, color: "#92400E" }}>🎂 {f.nombre}</div>
              ))}
            </div>
          )}

          {/* Próximos 7 días */}
          {cumpleanos.filter(f => esPróximo(f.fecha_dia, f.fecha_mes)).length > 0 && (
            <div style={{ background: "#EFF6FF", border: "1.5px solid #BFDBFE", borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#1D4ED8", marginBottom: 6 }}>📅 Próximos 7 días</div>
              {cumpleanos.filter(f => esPróximo(f.fecha_dia, f.fecha_mes)).map(f => (
                <div key={f.id} style={{ fontSize: 13, color: "#1E40AF", marginBottom: 3 }}>
                  {f.nombre} — {f.fecha_dia}/{f.fecha_mes} (en {diasHastaCumple(f.fecha_dia, f.fecha_mes)} días)
                </div>
              ))}
            </div>
          )}

          <input style={{ ...inputStyle, maxWidth: 300, marginBottom: 14 }} placeholder="🔍 Buscar..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />

          {/* Lista por mes */}
          {MESES_NOMBRES.map((mes, mi) => {
            const delMes = cumpleanos.filter(f => f.fecha_mes === mi + 1);
            if (delMes.length === 0) return null;
            return (
              <div key={mes} style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#1a6b6b", textTransform: "uppercase", letterSpacing: 1, marginBottom: 8, borderBottom: "1px solid #E5E7EB", paddingBottom: 4 }}>{mes}</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {delMes.sort((a,b) => a.fecha_dia - b.fecha_dia).map(f => {
                    const hoyEs = esHoy(f.fecha_dia, f.fecha_mes);
                    const proximo = esPróximo(f.fecha_dia, f.fecha_mes);
                    const dias = diasHastaCumple(f.fecha_dia, f.fecha_mes);
                    const edad = f.anio ? hoy.getFullYear() - f.anio + (mesHoy > f.fecha_mes || (mesHoy === f.fecha_mes && diaHoy >= f.fecha_dia) ? 0 : -1) : null;
                    return (
                      <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 12, background: hoyEs ? "#FEF3C7" : proximo ? "#EFF6FF" : "#F8FAFC", border: `1.5px solid ${hoyEs ? "#FCD34D" : proximo ? "#BFDBFE" : "#E5E7EB"}`, borderRadius: 10, padding: "10px 14px" }}>
                        <div style={{ width: 40, height: 40, borderRadius: "50%", background: hoyEs ? "#FCD34D" : "#e0f4f4", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}>
                          {hoyEs ? "🎉" : "🎂"}
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>{f.nombre}</div>
                          <div style={{ fontSize: 12, color: "#888" }}>
                            {f.fecha_dia} de {MESES_NOMBRES[f.fecha_mes - 1]}
                            {edad !== null && ` · cumple ${edad + 1} años`}
                            {f.descripcion && ` · ${f.descripcion}`}
                          </div>
                          <div style={{ fontSize: 11, color: hoyEs ? "#92400E" : proximo ? "#1D4ED8" : "#aaa", fontWeight: 600, marginTop: 2 }}>
                            {hoyEs ? "¡Hoy!" : proximo ? `En ${dias} días` : `En ${dias} días`}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button onClick={() => abrirEditar(f)} style={{ ...btnSecondary, padding: "4px 10px", fontSize: 12 }}>✎</button>
                          <button onClick={() => { if (window.confirm("¿Eliminar?")) eliminar(f.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 12, cursor: "pointer" }}>✕</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {cumpleanos.length === 0 && (
            <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}>
              <div style={{ fontSize: 40 }}>🎂</div>
              <div>No hay cumpleaños cargados</div>
              <div style={{ fontSize: 12, marginTop: 4 }}>Agregá los cumpleaños de tus profesionales derivantes</div>
            </div>
          )}
        </div>
      )}

      {/* ── DÍAS FESTIVOS ── */}
      {tab === "festivos" && (
        <div>
          {/* Hoy */}
          {diasFestivos.filter(f => esHoy(f.dia || f.fecha_dia, f.mes || f.fecha_mes)).length > 0 && (
            <div style={{ background: "linear-gradient(135deg, #D1FAE5, #A7F3D0)", border: "2px solid #34D399", borderRadius: 12, padding: "12px 16px", marginBottom: 14 }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#065F46", marginBottom: 4 }}>🏥 ¡Hoy se celebra!</div>
              {diasFestivos.filter(f => esHoy(f.dia || f.fecha_dia, f.mes || f.fecha_mes)).map((f, i) => (
                <div key={i} style={{ fontWeight: 700, fontSize: 15, color: "#065F46" }}>{f.nombre}</div>
              ))}
            </div>
          )}

          {diasFestivos.length === 0 && (
            <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}>
              <div style={{ fontSize: 36 }}>🏥</div>
              <div style={{ marginBottom: 12 }}>No hay días especiales cargados</div>
              <button onClick={async () => {
                for (const f of DIAS_FESTIVOS_DEFAULT) {
                  await agregar({ tipo: "festivo", nombre: f.nombre, fecha_dia: f.dia, fecha_mes: f.mes, anio: null, descripcion: "", categoria: "profesion", creado_por: usuario?.nombre || "" });
                }
              }} style={{ ...btnSecondary, fontSize: 13, background: "#e0f4f4", color: "#1a6b6b" }}>
                + Cargar días predeterminados de la profesión
              </button>
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {diasFestivos.map((f) => {
              const dia = f.fecha_dia;
              const mes = f.fecha_mes;
              const hoyEs = esHoy(dia, mes);
              const proximo = esPróximo(dia, mes);
              return (
                <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 12, background: hoyEs ? "#D1FAE5" : proximo ? "#EFF6FF" : "#F8FAFC", border: `1.5px solid ${hoyEs ? "#34D399" : proximo ? "#BFDBFE" : "#E5E7EB"}`, borderRadius: 10, padding: "10px 14px" }}>
                  <div style={{ width: 36, height: 36, borderRadius: "50%", background: hoyEs ? "#34D399" : "#e0f4f4", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flexShrink: 0 }}>
                    🏥
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{f.nombre}</div>
                    <div style={{ fontSize: 12, color: "#888" }}>{dia} de {MESES_NOMBRES[mes - 1]}{f.descripcion ? ` · ${f.descripcion}` : ""}</div>
                    {(hoyEs || proximo) && (
                      <div style={{ fontSize: 11, color: hoyEs ? "#065F46" : "#1D4ED8", fontWeight: 600, marginTop: 2 }}>
                        {hoyEs ? "¡Hoy!" : `En ${diasHastaCumple(dia, mes)} días`}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => abrirEditar(f)} style={{ ...btnSecondary, padding: "4px 10px", fontSize: 12 }}>✎</button>
                    <button onClick={() => { if (window.confirm("¿Eliminar?")) eliminar(f.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 12, cursor: "pointer" }}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal agregar/editar */}
      {modal && (
        <Modal title={editId ? "Editar fecha" : "Nueva fecha especial"} onClose={() => { setModal(false); setEditId(null); }}>
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            {[["cumpleaños","🎂 Cumpleaños"],["festivo","🏥 Día especial"]].map(([v,l]) => (
              <button key={v} type="button" onClick={() => setForm(f => ({ ...f, tipo: v }))}
                style={{ flex: 1, background: form.tipo === v ? "#1a6b6b" : "#F3F4F6", color: form.tipo === v ? "#fff" : "#555", border: "none", borderRadius: 8, padding: "8px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>{l}</button>
            ))}
          </div>
          <Field label="Nombre *"><input style={inputStyle} value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} placeholder={form.tipo === "cumpleaños" ? "Ej: Dr. García" : "Ej: Día del Fonoaudiólogo"} /></Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
            <Field label="Día *"><input type="number" min="1" max="31" style={inputStyle} value={form.fecha_dia} onChange={e => setForm(f => ({ ...f, fecha_dia: e.target.value }))} /></Field>
            <Field label="Mes *">
              <select style={selectStyle} value={form.fecha_mes} onChange={e => setForm(f => ({ ...f, fecha_mes: e.target.value }))}>
                <option value="">— Mes —</option>
                {MESES_NOMBRES.map((m, i) => <option key={i} value={i+1}>{m}</option>)}
              </select>
            </Field>
            {form.tipo === "cumpleaños" && (
              <Field label="Año nac."><input type="number" min="1920" max="2010" style={inputStyle} value={form.anio} onChange={e => setForm(f => ({ ...f, anio: e.target.value }))} placeholder="Opcional" /></Field>
            )}
          </div>
          {form.tipo === "cumpleaños" && (
            <Field label="Categoría">
              <select style={selectStyle} value={form.categoria} onChange={e => setForm(f => ({ ...f, categoria: e.target.value }))}>
                <option value="profesional">Profesional derivante</option>
                <option value="paciente">Paciente</option>
                <option value="otro">Otro</option>
              </select>
            </Field>
          )}
          <Field label="Descripción / Nota"><input style={inputStyle} value={form.descripcion} onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))} placeholder="Opcional" /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
            <button onClick={() => { setModal(false); setEditId(null); }} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}


// ─── STOCK ────────────────────────────────────────────────────────────────────
function useStock() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-stock-" + Math.random().toString(36).slice(2,6))
      .on("postgres_changes", { event: "*", schema: "public", table: "stock" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);
  async function cargar() {
    const { data } = await supabase.from("stock").select("*").order("created_at", { ascending: false });
    if (data) setItems(data);
    setLoading(false);
  }
  async function agregar(item) {
    const { data: row } = await supabase.from("stock").insert(item).select().single();
    if (row) setItems(s => [row, ...s]);
    return row;
  }
  async function actualizar(item) {
    const { data: filas, error } = await supabase.from("stock").update(item).eq("id", item.id).select();
    if (error) { console.error("Error actualizando stock:", error); return error; }
    // Supabase no da error si el update no modificó ninguna fila (ej: permisos): lo tratamos como error
    if (!filas || filas.length === 0) {
      const e = { message: "El cambio no se guardó en la base de datos (0 filas actualizadas)." };
      console.error("Error actualizando stock:", e, item);
      return e;
    }
    setItems(s => s.map(x => x.id === item.id ? { ...x, ...filas[0] } : x));
    return null;
  }
  async function eliminar(id) {
    const anterior = items.find(x => x.id === id) || null;
    const { error } = await supabase.from("stock").delete().eq("id", id);
    if (error) { console.error("Error eliminando stock:", error); alert(`No se pudo eliminar el registro de stock: ${error.message}`); return error; }
    setItems(s => s.filter(x => x.id !== id));
    // Queda registrado en Auditoría con todos los datos, para poder recuperarlo si hace falta
    if (anterior) logAuditoria(window.__sonaraUsuario, "ELIMINAR", "stock", `Stock ${[anterior.marca, anterior.modelo].filter(Boolean).join(" ")} (${anterior.estado || ""})`, anterior, null);
    return null;
  }
  return { items, loading, agregar, actualizar, eliminar };
}

const ESTADOS_STOCK = {
  pedido_ba:   { label: "Pedido a BS AS", bg: "#FFF7ED", color: "#C2410C" },
  disponible:  { label: "Disponible",    bg: "#D1FAE5", color: "#065F46" },
  reservado:   { label: "Reservado",     bg: "#FEF3C7", color: "#92400E" },
  vendido:     { label: "Vendido",       bg: "#DBEAFE", color: "#1E40AF" },
  comodato:    { label: "En comodato",   bg: "#E0E7FF", color: "#3730A3" },
  demo:        { label: "Demo",          bg: "#CFFAFE", color: "#0E7490" },
  devuelto:    { label: "Devuelto",      bg: "#EDE9FE", color: "#5B21B6" },
  reparacion:  { label: "En reparación", bg: "#FEE2E2", color: "#991B1B" },
};

// Etiqueta adicional, combinable con cualquier estado de ESTADOS_STOCK (ej: "Disponible" + "Fono externa")
const UBICACIONES_STOCK = {
  "":            { label: "—" },
  fono_externa:  { label: "Fono externa", bg: "#FDF4FF", color: "#86198F" },
};

function StockItem({ item, onEdit, onDelete, onUpdate, pacientes }) {
  const [abierto, setAbierto] = useState(false);
  const est = ESTADOS_STOCK[item.estado] || ESTADOS_STOCK.disponible;
  const pac = item.paciente_id ? pacientes.find(p => p.id === item.paciente_id) : null;
  const pacNombre = pac ? `${pac.apellido}, ${pac.nombre}` : null;

  return (
    <div style={{ borderBottom: "1px solid #F3F4F6" }}>
      <div onClick={() => setAbierto(a => !a)}
        style={{ background: "#fff", padding: "10px 16px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: "#555", display: "flex", gap: 8, flexWrap: "wrap" }}>
            {item.numero_serie && <span>Serie: <b>{item.numero_serie}</b></span>}
            {item.oido && item.oido !== "bilateral" && <span>👂 {item.oido}</span>}
            {item.color && <span>🎨 {item.color}</span>}
            {item.fecha_ingreso && <span>📅 {formatFecha(item.fecha_ingreso)}</span>}
          </div>
          {pacNombre && <div style={{ fontSize: 12, color: "#4338CA", marginTop: 2 }}>👤 {pacNombre}</div>}
          {item.notas && <div style={{ fontSize: 11, color: "#aaa", marginTop: 1 }}>{item.notas}</div>}
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
          <span style={{ background: est.bg, color: est.color, borderRadius: 20, padding: "2px 8px", fontSize: 11, fontWeight: 700 }}>{est.label}</span>
          {item.ubicacion && UBICACIONES_STOCK[item.ubicacion] && (
            <span style={{ background: UBICACIONES_STOCK[item.ubicacion].bg, color: UBICACIONES_STOCK[item.ubicacion].color, borderRadius: 20, padding: "2px 8px", fontSize: 11, fontWeight: 700 }}>{UBICACIONES_STOCK[item.ubicacion].label}</span>
          )}
          <button onClick={e => { e.stopPropagation(); onEdit(item); }} style={{ ...btnSecondary, padding: "3px 8px", fontSize: 11 }}>✎</button>
          <button onClick={e => { e.stopPropagation(); if (window.confirm("¿Eliminar?")) onDelete(item.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 6, padding: "3px 7px", fontSize: 11, cursor: "pointer" }}>✕</button>
        </div>
      </div>
      {abierto && (
        <div style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB", padding: "12px 16px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, marginBottom: 10 }}>
            {[
              ["Modelo", item.modelo], ["Marca", item.marca || "—"],
              ["N° de serie", item.numero_serie || "—"],
              ["Oído", item.oido], ["Color", item.color || "—"],
              ["Fecha ingreso", item.fecha_ingreso ? formatFecha(item.fecha_ingreso) : "—"],
            ].map(([label, val]) => val && val !== "—" ? (
              <div key={label} style={{ background: "#fff", borderRadius: 6, padding: "6px 10px" }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: "#888", textTransform: "uppercase" }}>{label}</div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{val}</div>
              </div>
            ) : null)}
          </div>
          {pacNombre && (
            <div style={{ background: "#EEF2FF", borderRadius: 8, padding: "8px 12px", marginBottom: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#4338CA", marginBottom: 2 }}>PACIENTE ASIGNADO</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#3730A3" }}>👤 {pacNombre}</div>
            </div>
          )}
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#555", marginBottom: 6 }}>Cambiar estado:</div>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {Object.entries(ESTADOS_STOCK).map(([k, v]) => (
                <button key={k} type="button" onClick={() => onUpdate({ ...item, estado: k })}
                  style={{ background: item.estado === k ? v.color : v.bg, color: item.estado === k ? "#fff" : v.color, border: `1.5px solid ${v.color}`, borderRadius: 8, padding: "3px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#555", marginBottom: 6 }}>Ubicación adicional:</div>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {Object.entries(UBICACIONES_STOCK).map(([k, v]) => (
                <button key={k || "ninguna"} type="button" onClick={() => onUpdate({ ...item, ubicacion: k })}
                  style={{ background: (item.ubicacion || "") === k ? (v.color || "#888") : (v.bg || "#F3F4F6"), color: (item.ubicacion || "") === k ? "#fff" : (v.color || "#888"), border: `1.5px solid ${v.color || "#D1D5DB"}`, borderRadius: 8, padding: "3px 10px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#555", marginBottom: 6 }}>Asignar a paciente:</div>
            <SelectorPaciente pacientes={pacientes} placeholder="— Sin asignar —" style={{ maxWidth: 300 }} value={item.paciente_id || ""}
              onChange={id => onUpdate({ ...item, paciente_id: id || null, estado: id && item.estado !== "reservado" ? "vendido" : item.estado })} />
          </div>
        </div>
      )}
    </div>
  );
}

function Stock({ data, db, usuario }) {
  const { items, loading, agregar, actualizar, eliminar } = useStock();
  const [modal, setModal] = useState(null);
  const [filtroEstado, setFiltroEstado] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [saving, setSaving] = useState(false);
  const [vista, setVista] = useState("audifonos"); // "audifonos" | "cargadores"

  const FORM_VACIO = {
    marca: "", modelo: "", numero_serie: "", oido: "bilateral", color: "",
    estado: "disponible", ubicacion: "", fecha_ingreso: today(), paciente_id: "", notas: ""
  };
  const [form, setForm] = useState(FORM_VACIO);

  // Los cargadores no van a la ficha del paciente (Audífonos actuales): solo quedan en la evolución.
  const esCargador = it => it.tipo === "cargador" || /charger|cargador/i.test(`${it.marca || ""} ${it.modelo || ""}`);

  // Si el ítem queda "vendido" y tiene un paciente asignado:
  //  - audífono: volcamos marca/modelo, N° de serie y fecha exacta de retiro a la ficha (der/izq/bilateral) y agregamos una entrada en la evolución.
  //  - cargador: solo agregamos una entrada nueva en la evolución (historia clínica).
  // `prev` es el ítem antes del cambio; la fecha de retiro/entrada de evolución solo se generan
  // cuando pasa a vendido o cambia de paciente, para no pisarlas al editar el ítem después.
  // Si el ítem pasa a "reservado" con paciente (p. ej. llegó el pedido de BS AS), se deja constancia en la evolución.
  // Solo en la transición (no al re-editar un ítem que ya estaba reservado para el mismo paciente).
  async function registrarReservaHC(item, prev) {
    if (!db || item.estado !== "reservado" || !item.paciente_id) return;
    if (prev && prev.estado === "reservado" && String(prev.paciente_id) === String(item.paciente_id)) return;
    const pac = data.pacientes.find(p => String(p.id) === String(item.paciente_id));
    if (!pac) return;
    const nombre = [item.marca, item.modelo].filter(Boolean).join(" ").trim();
    if (!nombre) return;
    const serie = (item.numero_serie || "").trim();
    const cargador = esCargador(item);
    const ladoTxt = cargador ? "" : item.oido === "izquierdo" ? " (oído izquierdo)" : item.oido === "derecho" ? " (oído derecho)" : " (bilateral)";
    const que = cargador ? "cargador" : "audífono";
    const detalle = `${que} ${nombre}${ladoTxt}${serie ? ` (N° de serie ${serie})` : ""}`;
    await db.agregarEntradaHC(pac.id, {
      fecha: hoyLocal(),
      tipo: cargador ? "Cargador reservado" : "Audífono reservado",
      descripcion: prev && prev.estado === "pedido_ba"
        ? `Llegó de Buenos Aires el ${detalle}. Queda reservado para el paciente.`
        : `Se reserva ${detalle} para el paciente.`,
    });
  }

  async function sincronizarAudifonoPaciente(item, prev) {
    if (item.estado === "reservado") return registrarReservaHC(item, prev);
    if (!db || item.estado !== "vendido" || !item.paciente_id) return;
    const pac = data.pacientes.find(p => p.id === item.paciente_id);
    if (!pac) return;
    const transicion = !prev || prev.estado !== "vendido" || prev.paciente_id !== item.paciente_id;
    const nombre = [item.marca, item.modelo].filter(Boolean).join(" ").trim();
    if (!nombre) return;
    const serie = (item.numero_serie || "").trim();

    if (esCargador(item)) {
      if (!transicion) return;
      await db.agregarEntradaHC(pac.id, {
        fecha: hoyLocal(),
        tipo: "Entrega de cargador",
        descripcion: `Se entrega cargador ${nombre}${serie ? ` (N° de serie ${serie})` : ""}.`,
      });
      return;
    }

    const cambios = {};
    const lados = item.oido === "izquierdo" ? ["izq"] : item.oido === "derecho" ? ["der"] : ["der", "izq"]; // bilateral: ambos oídos
    lados.forEach(l => {
      const fecha = transicion ? hoyLocal() : (pac[`audifono_${l}_fecha`] || hoyLocal());
      cambios[`audifono_${l}`] = nombre;
      cambios[`audifono_${l}_serie`] = serie;
      cambios[`audifono_${l}_fecha`] = fecha;
      cambios[`audifono_${l}_anio`] = fecha.split("-")[0];
    });
    await db.actualizarPaciente({ ...pac, ...cambios });

    // Evolución: entrada de entrega de audífono (solo al pasar a vendido / cambiar de paciente)
    if (transicion) {
      const ladoTxt = item.oido === "izquierdo" ? " (oído izquierdo)" : item.oido === "derecho" ? " (oído derecho)" : " (bilateral)";
      await db.agregarEntradaHC(pac.id, {
        fecha: hoyLocal(),
        tipo: "Entrega de audífono",
        descripcion: `Se entrega audífono ${nombre}${ladoTxt}${serie ? ` (N° de serie ${serie})` : ""}.`,
      });
    }
  }

  async function actualizarConSync(item) {
    const prev = items.find(x => x.id === item.id);
    await actualizar(item);
    await sincronizarAudifonoPaciente(item, prev);
  }

  // ── Vincular un "Pedido a BS AS" (registro provisorio con paciente) con la unidad real que llegó ──
  // Candidatas: mismo tipo (audífono/cargador), disponibles o reservadas sin paciente. Primero las del mismo modelo.
  function candidatosVinculo(pedido) {
    const clave = claveTexto(`${pedido.marca || ""} ${pedido.modelo || ""}`);
    return items
      .filter(x => x.id !== pedido.id && esCargador(x) === esCargador(pedido)
        && ["disponible", "reservado"].includes(x.estado) && !x.paciente_id)
      .map(x => ({ ...x, mismoModelo: claveTexto(`${x.marca || ""} ${x.modelo || ""}`) === clave }))
      .sort((a, b) => (b.mismoModelo - a.mismoModelo) || `${a.marca} ${a.modelo}`.localeCompare(`${b.marca} ${b.modelo}`));
  }

  // estadoDestino: "reservado" (queda en Stock › Reservado con el paciente) o "vendido" (pasa a la ficha del paciente)
  async function vincularPedidoConStock(pedido, unidad, estadoDestino = "reservado") {
    const pac = data.pacientes.find(p => String(p.id) === String(pedido.paciente_id));
    const nombrePac = pac ? `${pac.apellido}, ${pac.nombre}` : "";
    const descU = [unidad.marca, unidad.modelo].filter(Boolean).join(" ") + (unidad.numero_serie ? ` (Serie ${unidad.numero_serie})` : "");
    const esVenta = estadoDestino === "vendido";
    const txtDestino = esVenta
      ? `La unidad queda "Vendido" a ${nombrePac || "el paciente"} y se carga en su ficha (Audífonos actuales + evolución).`
      : `La unidad queda "Reservado" para ${nombrePac || "el paciente"} (la ves en Stock › Reservado).`;
    if (!window.confirm(`¿Vincular el pedido de ${nombrePac || "este paciente"} con:\n\n${descU}\n\n${txtDestino}\nEl registro provisorio de "Pedido a BS AS" se elimina.`)) return false;

    // 1) La unidad real pasa al estado elegido para el paciente
    // (se quita `mismoModelo`, que es solo para ordenar el desplegable y no es columna de la tabla)
    const { mismoModelo, ...unidadLimpia } = unidad;
    const unidadPrev = items.find(x => String(x.id) === String(unidad.id)) || unidadLimpia;
    const unidadNueva = {
      ...unidadLimpia, paciente_id: pedido.paciente_id, estado: estadoDestino,
      oido: unidad.oido && unidad.oido !== "bilateral" ? unidad.oido : (pedido.oido || unidad.oido),
      notas: [unidad.notas, `Vinculado a pedido BS AS · ${nombrePac}`, pedido.notas].filter(Boolean).join(" · "),
    };
    const err = await actualizar(unidadNueva);
    if (err) { alert(`No se pudo vincular la unidad: ${err.message || err}\n\nEl pedido a BS AS NO se borró.`); return false; }

    // Verificación en la base: solo seguimos si la unidad quedó realmente en el estado elegido para el paciente
    const { data: check, error: errCheck } = await supabase.from("stock").select("id, estado, paciente_id").eq("id", unidad.id).maybeSingle();
    if (errCheck || !check || check.estado !== estadoDestino || String(check.paciente_id) !== String(pedido.paciente_id)) {
      alert(`No se pudo confirmar que la unidad haya quedado "${(ESTADOS_STOCK[estadoDestino] || {}).label || estadoDestino}" para el paciente.\n\nEl pedido a BS AS NO se borró. Revisá la unidad y volvé a intentar.`);
      return false;
    }

    // Solo si se vende: volcar a la ficha del paciente + entrada en la evolución
    if (esVenta) await sincronizarAudifonoPaciente(unidadNueva, unidadPrev);
    // Si se reserva: entrada en la evolución avisando que llegó de BS AS (prev = el pedido provisorio)
    else await registrarReservaHC(unidadNueva, pedido);

    // 2) Si hay una venta del paciente con ese audífono y sin stock vinculado en ese lado, la enlazamos
    if (db && data.ventas) {
      const lado = pedido.oido === "izquierdo" ? "izq" : "der";
      const clave = claveTexto(`${pedido.marca || ""} ${pedido.modelo || ""}`);
      const venta = data.ventas
        .filter(v => v.paciente_id === pedido.paciente_id && !v[`stock_${lado}_id`]
          && claveTexto(`${v[`marca_${lado}`] || ""} ${v[`modelo_${lado}`] || ""}`) === clave)
        .sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""))[0];
      if (venta) await db.actualizarVenta({ ...venta, [`stock_${lado}_id`]: unidad.id });
    }

    // 3) Se elimina el registro provisorio del pedido (ya verificado que la unidad quedó reservada)
    await eliminar(pedido.id);
    // Si se estaba mirando el filtro "Pedido a BS AS", pasamos a "Reservado" para ver dónde quedó
    if (filtroEstado === "pedido_ba") setFiltroEstado(estadoDestino);
    return true;
  }

  // División del stock: audífonos vs. cargadores (misma clasificación que usa esCargador)
  const esVistaCargadores = vista === "cargadores";
  const itemsVista = items.filter(i => esCargador(i) === esVistaCargadores);
  const enStock = arr => arr.filter(i => i.estado !== "vendido").length;
  const cantAud = enStock(items.filter(i => !esCargador(i)));
  const cantCarg = enStock(items.filter(i => esCargador(i)));
  // Solo escribimos `tipo` si la columna existe en la tabla (select("*") la trae en cada fila)
  const tieneColTipo = items.length > 0 && "tipo" in items[0];

  // Búsqueda: marca/modelo/serie/color/ubicación o nombre y apellido del paciente asignado
  // (ignora tildes y el orden: "dario zaccari" = "Zaccari, Darío").
  // Si coincide por paciente, también muestra los vendidos para poder corroborar la venta.
  const qBusq = normalizar(busqueda).trim();
  const tokensBusq = qBusq.split(/\s+/).filter(Boolean);
  const lista = itemsVista.filter(i => {
    const pac = i.paciente_id ? data.pacientes.find(p => String(p.id) === String(i.paciente_id)) : null;
    const textoPac = pac ? normalizar(`${pac.nombre || ""} ${pac.apellido || ""}`) : "";
    const matchPac = tokensBusq.length > 0 && !!textoPac && tokensBusq.every(t => textoPac.includes(t));
    const matchItem = !qBusq || normalizar(`${i.marca} ${i.modelo} ${i.numero_serie} ${i.color} ${UBICACIONES_STOCK[i.ubicacion||""]?.label||""}`).includes(qBusq);
    const matchEstado = filtroEstado ? i.estado === filtroEstado : (i.estado !== "vendido" || matchPac);
    return matchEstado && (matchItem || matchPac);
  });

  // Group by modelo
  // (ignora mayúsculas, tildes, espacios de más y el orden de las palabras:
  //  "More 1" = "MORE 1" = "more  1"; "Oticon Charger 1.0 Mini RITE" = "Oticon Charger mini rite 1.0")
  const claveTexto = txt => normalizar(txt).split(/\s+/).filter(Boolean).sort().join(" ");
  const claveModelo = item => claveTexto(`${item.marca || ""} ${item.modelo || ""}`);
  const gruposNorm = {};
  lista.forEach(item => {
    const k = claveModelo(item) || "__sin__";
    if (!gruposNorm[k]) gruposNorm[k] = [];
    gruposNorm[k].push(item);
  });
  const grupos = {};
  Object.entries(gruposNorm).forEach(([k, arr]) => {
    const label = k === "__sin__" ? "Sin modelo"
      : `${arr[0].marca ? arr[0].marca.trim() + " " : ""}${(arr[0].modelo || "").trim()}`.replace(/\s+/g, " ").trim();
    grupos[label] = [...(grupos[label] || []), ...arr];
  });

  // Sugerencias para el formulario (sin duplicados por mayúsculas/tildes)
  const unicos = arr => {
    const vistos = {};
    arr.forEach(v => { const t = (v || "").trim(); const k = claveTexto(t); if (t && !vistos[k]) vistos[k] = t; });
    return Object.values(vistos).sort((a, b) => a.localeCompare(b));
  };
  const sugMarcas = unicos(itemsVista.map(i => i.marca));
  const sugModelos = unicos(itemsVista.filter(i => !form.marca || normalizar(i.marca).trim() === normalizar(form.marca).trim()).map(i => i.modelo));

  const stats = Object.fromEntries(Object.keys(ESTADOS_STOCK).map(k => [k, itemsVista.filter(i => i.estado === k).length]));

  async function guardar() {
    if (!form.marca && !form.modelo) return alert("Completá al menos el modelo.");
    setSaving(true);
    try {
      const payload = { ...form, paciente_id: form.paciente_id || null, creado_por: usuario?.nombre || "" };
      if (modal === "nuevo" && tieneColTipo) payload.tipo = esVistaCargadores ? "cargador" : "audifono";
      const prev = modal === "nuevo" ? null : items.find(x => x.id === modal);
      if (modal === "nuevo") await agregar(payload);
      else {
        const err = await actualizar({ ...payload, id: modal });
        if (err) { alert(`No se pudo guardar el cambio: ${err.message || err}`); return; }
      }
      await sincronizarAudifonoPaciente(payload, prev);
      setModal(null);
      setForm(FORM_VACIO);
    } finally { setSaving(false); }
  }

  function abrirEditar(item) {
    setForm({ ...FORM_VACIO, ...item });
    setVincIdModal("");
    setModal(item.id);
  }
  const [vincIdModal, setVincIdModal] = useState("");

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}>⏳ Cargando...</div>;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e" }}>📦 Stock de {esVistaCargadores ? "cargadores" : "audífonos"}</div>
        <button onClick={() => { setForm(FORM_VACIO); setModal("nuevo"); }} style={btnPrimary}>+ Agregar</button>
      </div>

      {/* Audífonos / Cargadores */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {[["audifonos", "👂 Audífonos", cantAud], ["cargadores", "🔌 Cargadores", cantCarg]].map(([k, label, cant]) => (
          <button key={k} onClick={() => { setVista(k); setFiltroEstado(""); }}
            style={{ background: vista === k ? "#1a1a2e" : "#F3F4F6", color: vista === k ? "#fff" : "#4B5563", border: "none", borderRadius: 20, padding: "6px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
            {label} <span style={{ opacity: 0.7, fontWeight: 600 }}>({cant})</span>
          </button>
        ))}
      </div>

      {/* Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))", gap: 8, marginBottom: 16 }}>
        {Object.entries(ESTADOS_STOCK).map(([k, v]) => (
          <div key={k} onClick={() => setFiltroEstado(filtroEstado === k ? "" : k)}
            style={{ background: filtroEstado === k ? v.bg : "#F8FAFC", border: `1.5px solid ${filtroEstado === k ? v.color : "#E5E7EB"}`, borderRadius: 10, padding: "8px 10px", cursor: "pointer", textAlign: "center" }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: v.color }}>{stats[k] || 0}</div>
            <div style={{ fontSize: 10, color: v.color, fontWeight: 600 }}>{v.label}</div>
          </div>
        ))}
        <div style={{ background: "#F0FDF4", border: "1.5px solid #BBF7D0", borderRadius: 10, padding: "8px 10px", textAlign: "center" }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: "#065F46" }}>{itemsVista.length}</div>
          <div style={{ fontSize: 10, color: "#065F46", fontWeight: 600 }}>Total</div>
        </div>
      </div>

      {/* Buscador */}
      <input style={{ ...inputStyle, maxWidth: 400, marginBottom: 14 }} placeholder="🔍 Buscar marca, modelo, serie o paciente..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />

      {/* Lista agrupada por modelo */}
      {lista.length === 0
        ? <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}><div style={{ fontSize: 40 }}>📦</div><div>Sin resultados</div></div>
        : <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {Object.entries(grupos).map(([modelo, modeloItems]) => (
            <div key={modelo} style={{ border: "1.5px solid #E5E7EB", borderRadius: 12, overflow: "hidden" }}>
              <div style={{ background: "#F8FAFC", padding: "10px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #E5E7EB" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 18 }}>{esVistaCargadores ? "🔌" : "👂"}</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15, color: "#1a1a2e" }}>{modelo}</div>
                    <div style={{ fontSize: 11, color: "#888" }}>{modeloItems.length} unidad{modeloItems.length !== 1 ? "es" : ""}</div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  {Object.entries(ESTADOS_STOCK).map(([k, v]) => {
                    const c = modeloItems.filter(i => i.estado === k).length;
                    if (!c) return null;
                    return <span key={k} style={{ background: v.bg, color: v.color, borderRadius: 20, padding: "2px 8px", fontSize: 10, fontWeight: 700 }}>{c} {v.label}</span>;
                  })}
                </div>
              </div>
              {modeloItems.map(item => (
                <StockItem key={item.id} item={item} pacientes={data.pacientes}
                  onEdit={abrirEditar} onDelete={eliminar} onUpdate={actualizarConSync} />
              ))}
            </div>
          ))}
        </div>
      }

      {/* Modal */}
      {modal && (
        <Modal title={modal === "nuevo" ? (esVistaCargadores ? "Nuevo cargador en stock" : "Nuevo audífono en stock") : "Editar stock"} onClose={() => { setModal(null); setForm(FORM_VACIO); }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Marca"><input style={inputStyle} list="stock-sug-marcas" value={form.marca} onChange={e => setForm(f => ({ ...f, marca: e.target.value }))} placeholder="Ej: Oticon" /></Field>
            <Field label="Modelo *"><input style={inputStyle} list="stock-sug-modelos" value={form.modelo} onChange={e => setForm(f => ({ ...f, modelo: e.target.value }))} placeholder="Elegí de la lista o escribí uno nuevo" /></Field>
            <datalist id="stock-sug-marcas">{sugMarcas.map(m => <option key={m} value={m} />)}</datalist>
            <datalist id="stock-sug-modelos">{sugModelos.map(m => <option key={m} value={m} />)}</datalist>
            <Field label="N° de serie"><input style={inputStyle} value={form.numero_serie} onChange={e => setForm(f => ({ ...f, numero_serie: e.target.value }))} /></Field>
            <Field label="Color"><input style={inputStyle} value={form.color} onChange={e => setForm(f => ({ ...f, color: e.target.value }))} placeholder="Ej: Beige..." /></Field>
            <Field label="Oído">
              <select style={selectStyle} value={form.oido} onChange={e => setForm(f => ({ ...f, oido: e.target.value }))}>
                <option value="bilateral">Bilateral</option>
                <option value="derecho">Derecho</option>
                <option value="izquierdo">Izquierdo</option>
              </select>
            </Field>
            <Field label="Estado">
              <select style={selectStyle} value={form.estado} onChange={e => setForm(f => ({ ...f, estado: e.target.value }))}>
                {Object.entries(ESTADOS_STOCK).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <Field label="Ubicación adicional">
              <select style={selectStyle} value={form.ubicacion || ""} onChange={e => setForm(f => ({ ...f, ubicacion: e.target.value }))}>
                {Object.entries(UBICACIONES_STOCK).map(([k, v]) => <option key={k || "ninguna"} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <Field label="Fecha ingreso"><input type="date" style={inputStyle} value={form.fecha_ingreso} onChange={e => setForm(f => ({ ...f, fecha_ingreso: e.target.value }))} /></Field>
          </div>
          <Field label="Asignar a paciente">
            <SelectorPaciente pacientes={data.pacientes} placeholder="— Sin asignar —" value={form.paciente_id || ""} onChange={id => setForm(f => ({ ...f, paciente_id: id || null }))} />
          </Field>
          {modal !== "nuevo" && form.estado === "pedido_ba" && form.paciente_id && (() => {
            const pedido = { ...(items.find(x => x.id === modal) || {}), ...form, id: modal };
            const cands = candidatosVinculo(pedido);
            return (
              <div style={{ background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 8, padding: "8px 12px", marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#C2410C", marginBottom: 6 }}>🔗 Vincular con unidad de stock (llegó el audífono):</div>
                {cands.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#9A3412" }}>No hay unidades disponibles/reservadas sin paciente. Cargá primero la unidad que llegó con su N° de serie.</div>
                ) : (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <select style={{ ...selectStyle, flex: 1, minWidth: 220 }} value={vincIdModal} onChange={e => setVincIdModal(e.target.value)}>
                      <option value="">— Elegí la unidad —</option>
                      {cands.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.mismoModelo ? "★ " : ""}{[c.marca, c.modelo].filter(Boolean).join(" ")}{c.numero_serie ? ` · Serie ${c.numero_serie}` : ""}{c.oido && c.oido !== "bilateral" ? ` · ${c.oido}` : ""} · {(ESTADOS_STOCK[c.estado] || {}).label || c.estado}
                        </option>
                      ))}
                    </select>
                    {[["reservado", "Reservar", "#92400E", "#FCD34D"], ["vendido", "Vender", "#1E40AF", "#93C5FD"]].map(([est, label, col, colOff]) => (
                      <button key={est} type="button" disabled={!vincIdModal} onClick={async () => {
                          const u = cands.find(c => String(c.id) === String(vincIdModal));
                          if (!u) return alert("No se encontró la unidad elegida. Cerrá y volvé a abrir el pedido.");
                          if (await vincularPedidoConStock(pedido, u, est)) { setModal(null); setForm(FORM_VACIO); setVincIdModal(""); }
                        }}
                        title={est === "vendido" ? "Queda Vendido y se carga en la ficha del paciente" : "Queda Reservado para el paciente"}
                        style={{ background: vincIdModal ? col : colOff, color: "#fff", border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: vincIdModal ? "pointer" : "default" }}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          <Field label="Notas"><textarea style={{ ...inputStyle, resize: "vertical", minHeight: 55 }} value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} /></Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
            <button onClick={() => { setModal(null); setForm(FORM_VACIO); }} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}




// ─── AUDITORIA ────────────────────────────────────────────────────────────────
function Auditoria({ db }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtroUsuario, setFiltroUsuario] = useState("");
  const [filtroAccion, setFiltroAccion] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [verDatos, setVerDatos] = useState(null);

  useEffect(() => {
    cargar();
  }, []);

  async function cargar() {
    setLoading(true);
    const { data } = await supabase.from("auditoria")
      .select("*").order("created_at", { ascending: false }).limit(500);
    if (data) setLogs(data);
    setLoading(false);
  }

  const usuarios = [...new Set(logs.map(l => l.usuario))].filter(Boolean);
  const acciones = ["CREAR", "EDITAR", "ELIMINAR"];

  const lista = logs.filter(l => {
    const mu = !filtroUsuario || l.usuario === filtroUsuario;
    const ma = !filtroAccion || l.accion === filtroAccion;
    const mb = !busqueda || l.descripcion.toLowerCase().includes(busqueda.toLowerCase()) || l.usuario.toLowerCase().includes(busqueda.toLowerCase());
    return mu && ma && mb;
  });

  const colores = {
    CREAR:   { bg: "#D1FAE5", color: "#065F46", icon: "➕" },
    EDITAR:  { bg: "#DBEAFE", color: "#1E40AF", icon: "✏️" },
    ELIMINAR:{ bg: "#FEE2E2", color: "#991B1B", icon: "🗑️" },
  };

  function formatDateTime(dt) {
    if (!dt) return "—";
    const d = new Date(dt);
    return `${d.toLocaleDateString("es-AR")} ${d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}`;
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e" }}>🔍 Auditoría de acciones</div>
        <button onClick={cargar} style={{ ...btnSecondary, fontSize: 12 }}>↺ Actualizar</button>
      </div>

      {/* Filtros */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <input style={{ ...inputStyle, minWidth: 200, flex: 1 }} placeholder="🔍 Buscar..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />
        <select style={{ ...selectStyle, minWidth: 150 }} value={filtroUsuario} onChange={e => setFiltroUsuario(e.target.value)}>
          <option value="">Todos los usuarios</option>
          {usuarios.map(u => <option key={u} value={u}>{u}</option>)}
        </select>
        <div style={{ display: "flex", gap: 4, background: "#F3F4F6", borderRadius: 8, padding: 3 }}>
          <button onClick={() => setFiltroAccion("")} style={{ background: !filtroAccion ? "#1a6b6b" : "transparent", color: !filtroAccion ? "#fff" : "#555", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>Todas</button>
          {acciones.map(a => (
            <button key={a} onClick={() => setFiltroAccion(filtroAccion === a ? "" : a)}
              style={{ background: filtroAccion === a ? colores[a]?.color : "transparent", color: filtroAccion === a ? "#fff" : "#555", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
              {colores[a]?.icon} {a}
            </button>
          ))}
        </div>
      </div>

      {/* Stats rápidas */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 16 }}>
        {acciones.map(a => {
          const c = colores[a];
          const n = logs.filter(l => l.accion === a).length;
          return (
            <div key={a} style={{ background: c.bg, border: `1.5px solid ${c.color}33`, borderRadius: 10, padding: "8px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: c.color }}>{n}</div>
              <div style={{ fontSize: 11, color: c.color, fontWeight: 600 }}>{c.icon} {a}</div>
            </div>
          );
        })}
      </div>

      {loading
        ? <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}>⏳ Cargando...</div>
        : lista.length === 0
        ? <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}>Sin registros</div>
        : <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {lista.map(log => {
            const c = colores[log.accion] || { bg: "#F3F4F6", color: "#374151", icon: "•" };
            return (
              <div key={log.id} style={{ background: "#fff", border: `1.5px solid ${c.color}22`, borderRadius: 10, padding: "10px 14px", display: "flex", gap: 12, alignItems: "flex-start" }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: c.bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>{c.icon}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <div>
                      <span style={{ fontWeight: 700, fontSize: 13, color: c.color }}>{log.accion}</span>
                      <span style={{ fontSize: 12, color: "#888", marginLeft: 8 }}>en {log.tabla}</span>
                    </div>
                    <span style={{ fontSize: 11, color: "#aaa", whiteSpace: "nowrap" }}>{formatDateTime(log.created_at)}</span>
                  </div>
                  <div style={{ fontSize: 13, color: "#374151", marginTop: 2 }}>{log.descripcion}</div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                    <span style={{ fontSize: 11, background: "#EEF2FF", color: "#4338CA", borderRadius: 10, padding: "1px 8px", fontWeight: 700 }}>👤 {log.usuario}</span>
                    {(log.datos_anteriores || log.datos_nuevos) && (
                      <button onClick={() => setVerDatos(verDatos === log.id ? null : log.id)}
                        style={{ background: "none", border: "none", color: "#1a6b6b", fontSize: 11, cursor: "pointer", fontWeight: 600 }}>
                        {verDatos === log.id ? "▲ Ocultar datos" : "▼ Ver datos"}
                      </button>
                    )}
                  </div>
                  {verDatos === log.id && (
                    <div style={{ marginTop: 8, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      {log.datos_anteriores && (
                        <div style={{ background: "#FEF2F2", borderRadius: 6, padding: "6px 8px", fontSize: 10 }}>
                          <div style={{ fontWeight: 700, color: "#991B1B", marginBottom: 4 }}>Antes</div>
                          <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-all", color: "#7F1D1D" }}>{JSON.stringify(log.datos_anteriores, null, 2).slice(0, 400)}</pre>
                        </div>
                      )}
                      {log.datos_nuevos && (
                        <div style={{ background: "#F0FDF4", borderRadius: 6, padding: "6px 8px", fontSize: 10 }}>
                          <div style={{ fontWeight: 700, color: "#065F46", marginBottom: 4 }}>Después</div>
                          <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-all", color: "#064E3B" }}>{JSON.stringify(log.datos_nuevos, null, 2).slice(0, 400)}</pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      }
    </div>
  );
}

// ─── GESTIÓN ──────────────────────────────────────────────────────────────────
function useGastos() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    cargar();
    const ch = supabase.channel("realtime-gastos-" + Math.random().toString(36).slice(2,6))
      .on("postgres_changes", { event: "*", schema: "public", table: "gastos" }, cargar)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, []);
  async function cargar() {
    const { data } = await supabase.from("gastos").select("*").order("dia_vencimiento");
    if (data) setItems(data);
    setLoading(false);
  }
  async function agregar(item) {
    const { data: row } = await supabase.from("gastos").insert(item).select().single();
    if (row) setItems(s => [...s, row].sort((a,b) => (a.dia_vencimiento||99) - (b.dia_vencimiento||99)));
    return row;
  }
  async function actualizar(item) {
    await supabase.from("gastos").update(item).eq("id", item.id);
    setItems(s => s.map(x => x.id === item.id ? item : x));
  }
  async function eliminar(id) {
    await supabase.from("gastos").delete().eq("id", id);
    setItems(s => s.filter(x => x.id !== id));
  }
  return { items, loading, agregar, actualizar, eliminar };
}

const GASTOS_CATEGORIAS = {
  alquiler:      { label: "Alquiler",           icon: "🏠", color: "#92400E", bg: "#FEF3C7" },
  impuestos:     { label: "Impuestos",           icon: "💡", color: "#1E40AF", bg: "#DBEAFE" },
  sueldos:       { label: "Sueldos",             icon: "👥", color: "#065F46", bg: "#D1FAE5" },
  impositivo:    { label: "Impositivo",          icon: "📋", color: "#6D28D9", bg: "#EDE9FE" },
  seguros:       { label: "Seguros / Servicios", icon: "🔒", color: "#374151", bg: "#F3F4F6" },
  otros:         { label: "Otros",               icon: "📌", color: "#0891B2", bg: "#E0F2FE" },
};

const GASTOS_PREDEFINIDOS = [
  { nombre: "Alquiler",                    categoria: "alquiler",   frecuencia: "mensual" },
  { nombre: "Agua Santafesina",            categoria: "impuestos",  frecuencia: "bimestral" },
  { nombre: "Luz / Electricidad",          categoria: "impuestos",  frecuencia: "bimestral" },
  { nombre: "Expensas",                    categoria: "impuestos",  frecuencia: "mensual" },
  { nombre: "Sueldo Empleado/a",           categoria: "sueldos",    frecuencia: "mensual" },
  { nombre: "IVA a pagar",                 categoria: "impositivo", frecuencia: "mensual" },
  { nombre: "Adelanto Ganancias",          categoria: "impositivo", frecuencia: "mensual" },
  { nombre: "Plan de Facilitación Ganancias", categoria: "impositivo", frecuencia: "mensual" },
  { nombre: "ADT Alarma",                  categoria: "seguros",    frecuencia: "mensual" },
  { nombre: "Seguro Incendios",            categoria: "seguros",    frecuencia: "mensual" },
];

function Gestion({ db, usuario }) {
  const { items, loading, agregar, actualizar, eliminar } = useGastos();
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [subTab, setSubTab] = useState("gastos"); // gastos | cobranzas
  const [seeded, setSeeded] = useState(false);

  const FORM_VACIO = {
    nombre: "", categoria: "alquiler", importe: "",
    dia_vencimiento: "", fecha_vencimiento: "", frecuencia: "mensual",
    estado: "pendiente", notas: ""
  };
  const [form, setForm] = useState(FORM_VACIO);

  const hoy = new Date();
  const diaHoy = hoy.getDate();
  const mesHoy = hoy.getMonth() + 1;
  const anioHoy = hoy.getFullYear();

  function diasHastaVenc(diaVenc) {
    if (!diaVenc) return null;
    let diff = diaVenc - diaHoy;
    if (diff < 0) diff += new Date(anioHoy, mesHoy, 0).getDate();
    return diff;
  }

  function esVenceHoy(item) {
    return item.dia_vencimiento === diaHoy;
  }
  function esProximo(item, dias = 7) {
    const d = diasHastaVenc(item.dia_vencimiento);
    return d !== null && d > 0 && d <= dias;
  }
  function esVencido(item) {
    const d = diasHastaVenc(item.dia_vencimiento);
    return d !== null && d > 20 && item.estado === "pendiente"; // más de 20 días = mes pasado
  }

  const lista = items.filter(i => !filtroCategoria || i.categoria === filtroCategoria);

  const totalMensual = items
    .filter(i => i.frecuencia === "mensual" && i.importe)
    .reduce((s, i) => s + (parseFloat(i.importe) || 0), 0);

  const vencenHoy = items.filter(esVenceHoy);
  const vencenProximo = items.filter(i => esProximo(i) && !esVenceHoy(i));

  async function guardar() {
    if (!form.nombre) return alert("Ingresá el nombre.");
    setSaving(true);
    try {
      const payload = {
        ...form,
        importe: parseFloat(form.importe) || null,
        dia_vencimiento: parseInt(form.dia_vencimiento) || null,
        creado_por: usuario?.nombre || ""
      };
      if (modal === "nuevo") await agregar(payload);
      else await actualizar({ ...payload, id: modal });
      setModal(null);
      setForm(FORM_VACIO);
    } finally { setSaving(false); }
  }

  async function marcarPagado(item) {
    await actualizar({ ...item, estado: "pagado" });
    // Crear recordatorio del próximo mes
    const proximoDia = item.dia_vencimiento;
    if (proximoDia) {
      const proxMes = mesHoy === 12 ? 1 : mesHoy + 1;
      const proxAnio = mesHoy === 12 ? anioHoy + 1 : anioHoy;
      const fechaProx = `${proxAnio}-${String(proxMes).padStart(2,"0")}-${String(proximoDia).padStart(2,"0")}`;
      await db.agregarRecordatorio({
        titulo: `💰 PAGAR ${item.nombre}${item.importe ? ` · $${parseFloat(item.importe).toLocaleString("es-AR")}` : ""}`,
        fecha: fechaProx,
        hora: "09:00",
        tipo: "gasto",
        paciente_id: null,
        descripcion: `Vencimiento ${item.nombre} — ${item.frecuencia}`,
        completado: false,
      });
    }
  }

  async function resetearMes() {
    if (!window.confirm("¿Resetear todos los gastos a 'pendiente' para el nuevo mes?")) return;
    for (const item of items) {
      if (item.estado === "pagado") await actualizar({ ...item, estado: "pendiente" });
    }
  }

  async function crearRecordatorioHoy(item) {
    await db.agregarRecordatorio({
      titulo: `💰 PAGAR ${item.nombre}${item.importe ? ` · $${parseFloat(item.importe).toLocaleString("es-AR")}` : ""}`,
      fecha: today(),
      hora: "09:00",
      tipo: "gasto",
      paciente_id: null,
      descripcion: `Vencimiento hoy: ${item.nombre}`,
      completado: false,
    });
    alert(`✅ Recordatorio creado para hoy: ${item.nombre}`);
  }

  async function seedGastos() {
    setSeeded(true);
    for (const g of GASTOS_PREDEFINIDOS) {
      await agregar({ ...g, importe: null, dia_vencimiento: null, estado: "pendiente", notas: "", creado_por: usuario?.nombre || "" });
    }
  }

  const pagadosMes = items.filter(i => i.estado === "pagado").length;
  const pendientesMes = items.filter(i => i.estado === "pendiente").length;
  const pctPagado = items.length > 0 ? Math.round((pagadosMes / items.length) * 100) : 0;

  // Cobranzas — ventas con saldo pendiente
  const ventasConSaldo = (db.data?.ventas || []).filter(v => {
    if (!v.paciente_id) return false;
    const pagos = Array.isArray(v.pagos) ? v.pagos : [];
    const totalPagado = pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0);
    const saldo = (parseFloat(v.precio) || 0) - totalPagado;
    return saldo > 0 && v.estado !== "perdido";
  }).map(v => {
    const pagos = Array.isArray(v.pagos) ? v.pagos : [];
    const totalPagado = pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0);
    const saldo = (parseFloat(v.precio) || 0) - totalPagado;
    const pac = (db.data?.pacientes || []).find(p => p.id === v.paciente_id);
    return { ...v, saldo, pacNombre: pac ? `${pac.apellido}, ${pac.nombre}` : "—", pac };
  }).sort((a, b) => b.saldo - a.saldo);

  const totalCobranzaPendiente = ventasConSaldo.reduce((s, v) => s + v.saldo, 0);

  const MESES_N = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#1a1a2e" }}>💼 Gestión</div>
      </div>

      {/* Sub-tabs */}
      <div style={{ display: "flex", gap: 4, background: "#F3F4F6", borderRadius: 10, padding: 4, marginBottom: 16, width: "fit-content" }}>
        <button onClick={() => setSubTab("gastos")}
          style={{ background: subTab === "gastos" ? "#1a6b6b" : "transparent", color: subTab === "gastos" ? "#fff" : "#555", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          💸 Gastos y vencimientos
        </button>
        <button onClick={() => setSubTab("cobranzas")}
          style={{ background: subTab === "cobranzas" ? "#065F46" : "transparent", color: subTab === "cobranzas" ? "#fff" : "#555", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          💰 Cobranzas pendientes {ventasConSaldo.length > 0 && <span style={{ background: "rgba(255,255,255,0.25)", borderRadius: 10, padding: "1px 6px", fontSize: 11 }}>{ventasConSaldo.length}</span>}
        </button>
      </div>

      {/* ── GASTOS ── */}
      {subTab === "gastos" && (
        <div>
          {/* Stats */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginBottom: 16 }}>
            <div style={{ background: "#FEF3C7", border: "1.5px solid #FDE68A", borderRadius: 12, padding: "12px 16px" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: "#92400E" }}>{pendientesMes}</div>
              <div style={{ fontSize: 11, color: "#92400E", fontWeight: 600 }}>⏳ Pendientes</div>
            </div>
            <div style={{ background: "#D1FAE5", border: "1.5px solid #A7F3D0", borderRadius: 12, padding: "12px 16px" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: "#065F46" }}>{pagadosMes}</div>
              <div style={{ fontSize: 11, color: "#065F46", fontWeight: 600 }}>✅ Pagados este mes</div>
            </div>
            <div style={{ background: "#EEF2FF", border: "1.5px solid #C7D2FE", borderRadius: 12, padding: "12px 16px" }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#4338CA" }}>${totalMensual.toLocaleString("es-AR")}</div>
              <div style={{ fontSize: 11, color: "#4338CA", fontWeight: 600 }}>📊 Total mensual estimado</div>
            </div>
            <div style={{ background: pctPagado >= 80 ? "#D1FAE5" : pctPagado >= 50 ? "#FEF3C7" : "#FEE2E2", border: "1.5px solid #E5E7EB", borderRadius: 12, padding: "12px 16px" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: pctPagado >= 80 ? "#065F46" : pctPagado >= 50 ? "#92400E" : "#991B1B" }}>{pctPagado}%</div>
              <div style={{ fontSize: 11, color: "#555", fontWeight: 600 }}>📈 Cumplimiento mes</div>
              <div style={{ background: "rgba(255,255,255,0.5)", borderRadius: 10, height: 5, overflow: "hidden", marginTop: 4 }}>
                <div style={{ height: "100%", width: `${pctPagado}%`, background: pctPagado >= 80 ? "#065F46" : pctPagado >= 50 ? "#92400E" : "#991B1B", borderRadius: 10 }} />
              </div>
            </div>
          </div>

          {/* Alertas vencen hoy */}
          {vencenHoy.length > 0 && (
            <div style={{ background: "linear-gradient(135deg, #FEF3C7, #FDE68A)", border: "2px solid #FCD34D", borderRadius: 12, padding: "12px 16px", marginBottom: 14 }}>
              <div style={{ fontWeight: 800, color: "#92400E", marginBottom: 8 }}>⚠️ Vencen HOY</div>
              {vencenHoy.map(item => (
                <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "rgba(255,255,255,0.6)", borderRadius: 8, padding: "8px 12px", marginBottom: 4 }}>
                  <div>
                    <span style={{ fontWeight: 700, fontSize: 14 }}>{GASTOS_CATEGORIAS[item.categoria]?.icon} {item.nombre}</span>
                    {item.importe && <span style={{ fontSize: 13, color: "#92400E", marginLeft: 8 }}>${parseFloat(item.importe).toLocaleString("es-AR")}</span>}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => crearRecordatorioHoy(item)} style={{ background: "#92400E", color: "#fff", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontWeight: 700 }}>🔔 Recordatorio</button>
                    {item.estado !== "pagado" && <button onClick={() => marcarPagado(item)} style={{ background: "#065F46", color: "#fff", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontWeight: 700 }}>✅ Pagar</button>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Próximos 7 días */}
          {vencenProximo.length > 0 && (
            <div style={{ background: "#EFF6FF", border: "1.5px solid #BFDBFE", borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#1D4ED8", marginBottom: 6 }}>📅 Vencen en los próximos 7 días</div>
              {vencenProximo.map(item => (
                <div key={item.id} style={{ fontSize: 13, color: "#1E40AF", marginBottom: 3, display: "flex", justifyContent: "space-between" }}>
                  <span>{GASTOS_CATEGORIAS[item.categoria]?.icon} {item.nombre} — día {item.dia_vencimiento}</span>
                  <span style={{ fontWeight: 700 }}>en {diasHastaVenc(item.dia_vencimiento)} días{item.importe ? ` · $${parseFloat(item.importe).toLocaleString("es-AR")}` : ""}</span>
                </div>
              ))}
            </div>
          )}

          {/* Acciones */}
          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
            <button onClick={() => { setForm(FORM_VACIO); setModal("nuevo"); }} style={btnPrimary}>+ Agregar gasto</button>
            {items.length === 0 && !seeded && (
              <button onClick={seedGastos} style={{ ...btnSecondary, background: "#e0f4f4", color: "#1a6b6b" }}>📋 Cargar gastos predefinidos</button>
            )}
            <button onClick={resetearMes} style={{ ...btnSecondary, fontSize: 12 }}>↺ Resetear mes</button>
          </div>

          {/* Filtro por categoría */}
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 12 }}>
            <button onClick={() => setFiltroCategoria("")} style={{ background: !filtroCategoria ? "#1a1a2e" : "#F3F4F6", color: !filtroCategoria ? "#fff" : "#555", border: "none", borderRadius: 20, padding: "3px 12px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Todos</button>
            {Object.entries(GASTOS_CATEGORIAS).map(([k, v]) => {
              const n = items.filter(i => i.categoria === k).length;
              if (!n) return null;
              return (
                <button key={k} onClick={() => setFiltroCategoria(filtroCategoria === k ? "" : k)}
                  style={{ background: filtroCategoria === k ? v.color : v.bg, color: filtroCategoria === k ? "#fff" : v.color, border: "none", borderRadius: 20, padding: "3px 12px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                  {v.icon} {v.label} ({n})
                </button>
              );
            })}
          </div>

          {/* Lista de gastos agrupada por categoría */}
          {loading
            ? <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}>⏳ Cargando...</div>
            : lista.length === 0
            ? <div style={{ textAlign: "center", padding: 30, color: "#aaa" }}><div style={{ fontSize: 36 }}>💸</div><div>No hay gastos cargados</div></div>
            : Object.entries(GASTOS_CATEGORIAS).map(([catKey, cat]) => {
              const gastosCat = lista.filter(i => i.categoria === catKey);
              if (gastosCat.length === 0) return null;
              return (
                <div key={catKey} style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: cat.color, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ background: cat.bg, borderRadius: 6, padding: "2px 8px" }}>{cat.icon} {cat.label}</span>
                    <span style={{ color: "#aaa", fontWeight: 400 }}>
                      ${gastosCat.reduce((s, i) => s + (parseFloat(i.importe) || 0), 0).toLocaleString("es-AR")} / mes
                    </span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {gastosCat.sort((a,b) => (a.dia_vencimiento||99) - (b.dia_vencimiento||99)).map(item => {
                      const dias = diasHastaVenc(item.dia_vencimiento);
                      const pagado = item.estado === "pagado";
                      const venceHoyItem = esVenceHoy(item);
                      const proximoItem = esProximo(item);
                      return (
                        <div key={item.id} style={{
                          background: pagado ? "#F0FDF4" : venceHoyItem ? "#FEF3C7" : proximoItem ? "#EFF6FF" : "#fff",
                          border: `1.5px solid ${pagado ? "#BBF7D0" : venceHoyItem ? "#FCD34D" : proximoItem ? "#BFDBFE" : "#E5E7EB"}`,
                          borderRadius: 10, padding: "10px 14px",
                          display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12
                        }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                              <span style={{ fontWeight: 700, fontSize: 14 }}>{item.nombre}</span>
                              {pagado && <span style={{ background: "#D1FAE5", color: "#065F46", borderRadius: 20, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}>✅ Pagado</span>}
                              {!pagado && venceHoyItem && <span style={{ background: "#FEF3C7", color: "#92400E", borderRadius: 20, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}>⚠️ Vence hoy</span>}
                              {!pagado && proximoItem && <span style={{ background: "#EFF6FF", color: "#1D4ED8", borderRadius: 20, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}>📅 {dias}d</span>}
                            </div>
                            <div style={{ fontSize: 12, color: "#888", marginTop: 2, display: "flex", gap: 10, flexWrap: "wrap" }}>
                              {item.dia_vencimiento && <span>Vence: día {item.dia_vencimiento}</span>}
                              <span style={{ textTransform: "capitalize" }}>{item.frecuencia}</span>
                              {item.notas && <span>· {item.notas}</span>}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
                            {item.importe && <span style={{ fontWeight: 800, fontSize: 15, color: pagado ? "#065F46" : "#1a1a2e" }}>${parseFloat(item.importe).toLocaleString("es-AR")}</span>}
                            {!pagado && (
                              <button onClick={() => marcarPagado(item)} style={{ background: "#065F46", color: "#fff", border: "none", borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontWeight: 700 }}>✅ Pagar</button>
                            )}
                            {pagado && (
                              <button onClick={() => actualizar({ ...item, estado: "pendiente" })} style={{ ...btnSecondary, padding: "5px 9px", fontSize: 11 }}>↩</button>
                            )}
                            <button onClick={() => { setForm({ nombre: item.nombre, categoria: item.categoria, importe: item.importe || "", dia_vencimiento: item.dia_vencimiento || "", fecha_vencimiento: item.fecha_vencimiento || "", frecuencia: item.frecuencia, estado: item.estado, notas: item.notas || "" }); setModal(item.id); }} style={{ ...btnSecondary, padding: "5px 9px", fontSize: 12 }}>✎</button>
                            <button onClick={() => { if (window.confirm("¿Eliminar?")) eliminar(item.id); }} style={{ background: "#FEE2E2", color: "#991B1B", border: "none", borderRadius: 7, padding: "5px 8px", fontSize: 12, cursor: "pointer" }}>✕</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          }
        </div>
      )}

      {/* ── COBRANZAS ── */}
      {subTab === "cobranzas" && (
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 16 }}>
            <div style={{ background: "#FEE2E2", border: "1.5px solid #FECACA", borderRadius: 12, padding: "14px 16px" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: "#991B1B" }}>{ventasConSaldo.length}</div>
              <div style={{ fontSize: 12, color: "#991B1B", fontWeight: 600 }}>💰 Ventas con saldo pendiente</div>
            </div>
            <div style={{ background: "#FEF3C7", border: "1.5px solid #FDE68A", borderRadius: 12, padding: "14px 16px" }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#92400E" }}>${totalCobranzaPendiente.toLocaleString("es-AR")}</div>
              <div style={{ fontSize: 12, color: "#92400E", fontWeight: 600 }}>📊 Total a cobrar</div>
            </div>
          </div>

          {ventasConSaldo.length === 0
            ? <div style={{ textAlign: "center", padding: 40, color: "#aaa" }}><div style={{ fontSize: 40 }}>✅</div><div>Sin cobranzas pendientes</div></div>
            : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {ventasConSaldo.map(v => {
                const cv = COLORES_VENTA[v.estado] || { bg: "#F3F4F6", color: "#374151", label: v.estado };
                const pagos = Array.isArray(v.pagos) ? v.pagos : [];
                const totalPagado = pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0);
                return (
                  <div key={v.id} style={{ background: "#fff", border: "1.5px solid #FDE68A", borderRadius: 12, padding: "12px 16px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{v.pacNombre}</div>
                        <div style={{ fontSize: 12, color: "#888", marginTop: 2, display: "flex", gap: 10, flexWrap: "wrap" }}>
                          <span>{formatFecha(v.fecha)}</span>
                          {(v.marca_der || v.marca_izq) && <span>👂 {[v.marca_der, v.modelo_der].filter(Boolean).join(" ")}</span>}
                          <span style={{ background: cv.bg, color: cv.color, borderRadius: 10, padding: "0 6px", fontWeight: 700 }}>{cv.label}</span>
                        </div>
                        {/* Barra de cobro */}
                        <div style={{ marginTop: 8 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#888", marginBottom: 3 }}>
                            <span>Cobrado: ${totalPagado.toLocaleString("es-AR")} / ${(parseFloat(v.precio)||0).toLocaleString("es-AR")}</span>
                            <span style={{ fontWeight: 700, color: "#92400E" }}>Saldo: ${v.saldo.toLocaleString("es-AR")}</span>
                          </div>
                          <div style={{ background: "#F3F4F6", borderRadius: 10, height: 8, overflow: "hidden" }}>
                            <div style={{ height: "100%", background: "#059669", borderRadius: 10, width: `${Math.min(100, (totalPagado/(parseFloat(v.precio)||1))*100)}%`, transition: "width 0.3s" }} />
                          </div>
                        </div>
                        {/* Condición de pago */}
                        {v.condicion_pago_paciente && (
                          <div style={{ fontSize: 11, color: "#555", marginTop: 4 }}>💳 {v.condicion_pago_paciente}</div>
                        )}
                      </div>
                      <div style={{ flexShrink: 0 }}>
                        <button onClick={async () => {
                          await db.agregarRecordatorio({
                            titulo: `💰 COBRAR a ${v.pacNombre} · $${v.saldo.toLocaleString("es-AR")}`,
                            fecha: today(),
                            hora: "09:00",
                            tipo: "cobranza",
                            paciente_id: v.paciente_id,
                            descripcion: `Saldo pendiente venta ${v.marca_der || ""} ${v.modelo_der || ""}`,
                            completado: false,
                          });
                          alert(`✅ Recordatorio creado`);
                        }} style={{ ...btnSecondary, background: "#FEF3C7", color: "#92400E", fontSize: 12, padding: "6px 12px" }}>
                          🔔 Recordar
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          }
        </div>
      )}

      {/* Modal agregar/editar gasto */}
      {modal && (
        <Modal title={modal === "nuevo" ? "Nuevo gasto" : "Editar gasto"} onClose={() => { setModal(null); setForm(FORM_VACIO); }}>
          <Field label="Nombre *">
            <input style={inputStyle} value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} placeholder="Ej: Alquiler, IVA..." />
          </Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="Categoría">
              <select style={selectStyle} value={form.categoria} onChange={e => setForm(f => ({ ...f, categoria: e.target.value }))}>
                {Object.entries(GASTOS_CATEGORIAS).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
              </select>
            </Field>
            <Field label="Frecuencia">
              <select style={selectStyle} value={form.frecuencia} onChange={e => setForm(f => ({ ...f, frecuencia: e.target.value }))}>
                <option value="mensual">Mensual</option>
                <option value="bimestral">Bimestral</option>
                <option value="trimestral">Trimestral</option>
                <option value="semestral">Semestral</option>
                <option value="anual">Anual</option>
                <option value="unica">Única vez</option>
              </select>
            </Field>
            <Field label="Importe ($)">
              <input type="number" style={inputStyle} value={form.importe} onChange={e => setForm(f => ({ ...f, importe: e.target.value }))} placeholder="Monto estimado" />
            </Field>
            <Field label="Día de vencimiento">
              <input type="number" min="1" max="31" style={inputStyle} value={form.dia_vencimiento} onChange={e => setForm(f => ({ ...f, dia_vencimiento: e.target.value }))} placeholder="Ej: 10, 15, 25..." />
            </Field>
          </div>
          <Field label="Notas">
            <textarea style={{ ...inputStyle, resize: "vertical", minHeight: 55 }} value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} />
          </Field>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
            <button onClick={() => { setModal(null); setForm(FORM_VACIO); }} style={btnSecondary}>Cancelar</button>
            <button onClick={guardar} disabled={saving} style={btnPrimary}>{saving ? "Guardando..." : "Guardar"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}


function AppInner() {
  const [autenticado, setAutenticado] = useState(() => sessionStorage.getItem("sonara_auth") === "1");
  const [usuarioActual, setUsuarioActual] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem("sonara_usuario") || "null"); } catch { return null; }
  });
  const [tab, setTab] = useState("turnos");
  const [pacienteAEditar, setPacienteAEditar] = useState(null);
  const [ventaAAbrir, setVentaAAbrir] = useState(null);
  const abrirVenta = id => { setVentaAAbrir(id); setTab("ventas"); };
  const db = useSupabase();
  const { data, loading, error } = db;

  if (!autenticado || !usuarioActual) return <LoginScreen onLogin={u => { setAutenticado(true); setUsuarioActual(u); window.__sonaraUsuario = u?.nombre || u?.usuario || ""; }} />;
  // expose db for UndoButton
  window.__sonaraUsuario = usuarioActual?.nombre || usuarioActual?.usuario || "";

  const recVencidos = data.recordatorios.filter(r => !r.completado && r.fecha < today()).length;
  const turnosHoy = data.turnos.filter(t => t.fecha === today()).length;
  const deudaPendiente = data.compras.filter(c => c.estado === "pendiente").length;

  const TABS = [
    { id: "dashboard", label: "Inicio", icon: "🏠" },
    { id: "turnos", label: "Turnos", icon: "📅", badge: turnosHoy > 0 ? turnosHoy : null },
    { id: "pacientes", label: "Pacientes", icon: "👤" },
    { id: "ventas", label: "Presupuestos", icon: "🧾" },
    { id: "compras", label: "Insumos", icon: "🛍️", badge: deudaPendiente > 0 ? deudaPendiente : null, badgeColor: "#D97706" },

    { id: "estadisticas", label: "Estadísticas", icon: "📊" },
    { id: "profesionales",  label: "Derivadores",    icon: "🔗" },
    { id: "disponibilidad", label: "Disponibilidad", icon: "🗓️" },
    { id: "fechas",         label: "Cumpleaños",    icon: "🎂" },
    { id: "stock",          label: "Stock",          icon: "📦" },
    ...(usuarioActual?.rol === "profesional" ? [{ id: "auditoria", label: "Auditoría", icon: "🔍" }] : []),
  ].filter(t => !Array.isArray(usuarioActual?.tabs) || usuarioActual.tabs.includes(t.id));
  // Si el usuario tiene acceso restringido, solo puede renderizar sus pestañas permitidas
  const puedeVer = (id) => !Array.isArray(usuarioActual?.tabs) || usuarioActual.tabs.includes(id);

  if (loading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", fontFamily: "system-ui", background: "#f0f7f7" }}>
      <div style={{ textAlign: "center" }}>
        <img src="/logo-sonara.png" alt="Sonara Audiología" style={{ height: 90, objectFit: "contain", marginBottom: 24 }} />
        <div style={{ fontSize: 14, color: "#1a6b6b", marginTop: 8, fontWeight: 600 }}>Cargando...</div>
        <div style={{ width: 200, height: 3, background: "#e0f0f0", borderRadius: 10, margin: "12px auto 0", overflow: "hidden" }}>
          <div style={{ width: "60%", height: "100%", background: "#b5cc2e", borderRadius: 10, animation: "none" }} />
        </div>
      </div>
    </div>
  );

  if (error) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", fontFamily: "system-ui" }}>
      <div style={{ textAlign: "center", maxWidth: 400, padding: 32 }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#DC2626" }}>Error de conexión</div>
        <div style={{ fontSize: 14, color: "#666", marginTop: 8 }}>No se pudo conectar con la base de datos.</div>
        <div style={{ background: "#F8FAFC", borderRadius: 8, padding: "10px 14px", marginTop: 16, fontSize: 12, color: "#555", textAlign: "left" }}>{error}</div>
      </div>
    </div>
  );

  const saldoPaciente = (pacId) => data.compras
    .filter(c => c.paciente_id === pacId && c.estado === "pendiente")
    .reduce((s, c) => s + ((parseFloat(c.total) || 0) - (parseFloat(c.seña) || 0)), 0);

  return (
    <div style={{ fontFamily: "'Segoe UI', system-ui, sans-serif", maxWidth: tab === "turnos" ? "none" : 960, margin: "0 auto", paddingBottom: 40, minWidth: 0 }}>
      <div style={{ background: "#fff", padding: "12px 28px", borderBottom: "3px solid #1a6b6b", boxShadow: "0 2px 12px rgba(26,107,107,0.1)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <img src="/logo-sonara.png" alt="Sonara Audiología" style={{ height: 56, objectFit: "contain" }} />
          <div style={{ width: 1, height: 36, background: "#e0f0f0" }} />
          <div style={{ color: "#1a6b6b", fontSize: 12, letterSpacing: 1, fontWeight: 600, opacity: 0.7 }}>Sistema de Gestión</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 4, padding: "10px 16px", background: "#fff", borderBottom: "2px solid #e0f0f0", overflowX: "auto" }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{ position: "relative", background: tab === t.id ? "#1a6b6b" : "transparent", color: tab === t.id ? "#fff" : "#555", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 14, fontWeight: tab === t.id ? 700 : 500, cursor: "pointer", whiteSpace: "nowrap" }}>
            {t.icon} {t.label}
            {t.badge && <span style={{ position: "absolute", top: 2, right: 2, background: t.badgeColor || "#4338CA", color: "#fff", borderRadius: 20, fontSize: 10, fontWeight: 700, padding: "1px 5px" }}>{t.badge}</span>}
          </button>
        ))}
      </div>
      <div style={{ padding: "12px 10px" }}>
        {!puedeVer(tab) && (
          <div style={{ textAlign: "center", padding: 40, color: "#888", fontSize: 14 }}>No tenés acceso a esta sección.</div>
        )}
        {puedeVer(tab) && <>
        {tab === "dashboard"     && <Dashboard data={data} db={db} onNavigate={id => setTab(id === "turno" ? "turnos" : id === "paciente" ? "pacientes" : "turnos")} />}
        {tab === "turnos"        && <Turnos data={data} db={db} saldoPaciente={saldoPaciente} usuario={usuarioActual} onNavigate={setTab} onEditarPaciente={id => { setPacienteAEditar(id); setTab("pacientes"); }} onAbrirVenta={abrirVenta} />}
        {tab === "pacientes"     && <Pacientes data={data} db={db} usuario={usuarioActual} pacienteAEditar={pacienteAEditar} onPacienteEditado={() => setPacienteAEditar(null)} onAbrirVenta={abrirVenta} />}
        {tab === "ventas"        && <Ventas data={data} db={db} usuario={usuarioActual} ventaAAbrir={ventaAAbrir} onVentaAbierta={() => setVentaAAbrir(null)} />}
        {tab === "compras"       && <Compras data={data} db={db} usuario={usuarioActual} />}

        {tab === "estadisticas"  && <Estadisticas data={data} />}
        {tab === "profesionales" && <Profesionales data={data} />}
        {tab === "disponibilidad" && <Disponibilidad usuario={usuarioActual} />}
        {tab === "fechas"         && <FechasEspeciales usuario={usuarioActual} />}
        {tab === "stock"          && <Stock data={data} db={db} usuario={usuarioActual} />}
        {tab === "auditoria"      && usuarioActual?.rol === "profesional" && <Auditoria db={db} />}
        {tab === "gestion"        && usuarioActual?.rol === "profesional" && <Gestion db={db} usuario={usuarioActual} />}
        </>}
      </div>
      <UndoButton db={db} />
    </div>
  );
}


// ─── UNDO / REDO BUTTONS ──────────────────────────────────────────────────────
function UndoButton({ db }) {
  const [ultimo, setUltimo] = React.useState(null);
  const [ultimoRedo, setUltimoRedo] = React.useState(null);
  const [ocupado, setOcupado] = React.useState(false);

  React.useEffect(() => {
    function update() {
      setUltimo((window.__sonaraUndo || [])[0] || null);
      setUltimoRedo((window.__sonaraRedo || [])[0] || null);
    }
    window.addEventListener("sonara-undo-update", update);
    update();
    return () => window.removeEventListener("sonara-undo-update", update);
  }, []);

  async function ejecutar(fn) {
    if (ocupado) return;
    setOcupado(true);
    try { await fn(); } finally { setOcupado(false); }
  }

  const estiloBtn = (activo) => ({
    background: activo ? "#1a1a2e" : "#E5E7EB",
    color: activo ? "#fff" : "#9CA3AF",
    border: "none", borderRadius: 12, padding: "10px 18px", fontSize: 13, fontWeight: 700,
    cursor: activo ? "pointer" : "not-allowed",
    boxShadow: activo ? "0 4px 20px rgba(0,0,0,0.25)" : "none",
    display: "flex", alignItems: "center", gap: 8, transition: "all 0.2s",
    opacity: ocupado ? 0.6 : 1,
  });
  const hoverOn = (activo) => e => { if (activo) e.currentTarget.style.background = "#1a6b6b"; };
  const hoverOff = (activo) => e => { if (activo) e.currentTarget.style.background = "#1a1a2e"; };

  return (
    <div style={{ position: "fixed", bottom: 20, right: 20, zIndex: 9999, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          onClick={() => ultimo && ejecutar(db.deshacerUltima)}
          disabled={!ultimo || ocupado}
          style={estiloBtn(!!ultimo)}
          onMouseEnter={hoverOn(!!ultimo)} onMouseLeave={hoverOff(!!ultimo)}
          title={ultimo ? `Deshacer: ${ultimo.descripcion}` : "No hay acciones para deshacer"}
        >
          ↩ Deshacer
        </button>
        <button
          onClick={() => ultimoRedo && ejecutar(db.rehacerUltima)}
          disabled={!ultimoRedo || ocupado}
          style={estiloBtn(!!ultimoRedo)}
          onMouseEnter={hoverOn(!!ultimoRedo)} onMouseLeave={hoverOff(!!ultimoRedo)}
          title={ultimoRedo ? `Rehacer: ${ultimoRedo.descripcion}` : "No hay acciones para rehacer"}
        >
          ↪ Rehacer
        </button>
      </div>
      {ultimo && (
        <div style={{ background: "rgba(0,0,0,0.7)", color: "#fff", borderRadius: 8, padding: "4px 10px", fontSize: 11, maxWidth: 250, textAlign: "right" }}>
          {ultimo.descripcion}
        </div>
      )}
    </div>
  );
}

// ─── CONFIRMACIÓN PÚBLICA DE TURNO ───────────────────────────────────────────
// Página sin login que abre el paciente desde el link del recordatorio de WhatsApp
// (?turno=<id>&k=<firma>). Solo muestra su nombre, fecha y hora, y le deja
// confirmar o cancelar. Si cancela, se crea un recordatorio para el equipo.
function ConfirmarTurnoPublico({ turnoId, firma }) {
  const [fase, setFase] = useState("cargando"); // cargando | listo | guardando | invalido | error
  const [turno, setTurno] = useState(null);
  const [pac, setPac] = useState({ nombre: "", apellido: "" });
  const [preguntaCancelar, setPreguntaCancelar] = useState(false);
  const [resultado, setResultado] = useState(null); // "confirmado" | "cancelado"

  useEffect(() => {
    (async () => {
      try {
        const { data: t, error } = await supabase.from("turnos")
          .select("id, paciente_id, fecha, hora, estado").eq("id", turnoId).maybeSingle();
        if (error) { setFase(error.code === "22P02" ? "invalido" : "error"); return; }
        if (!t || firmaTurno(t) !== firma) { setFase("invalido"); return; }
        const { data: p } = await supabase.from("pacientes").select("nombre, apellido").eq("id", t.paciente_id).maybeSingle();
        setTurno(t);
        setPac({ nombre: p?.nombre || "", apellido: p?.apellido || "" });
        setFase("listo");
      } catch (e) { console.error(e); setFase("error"); }
    })();
  }, [turnoId, firma]);

  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const diaTxt = turno ? DIAS[new Date(turno.fecha + "T12:00:00").getDay()] : "";
  const horaTxt = turno?.hora ? turno.hora.slice(0, 5) : "";
  const cuando = turno ? `${diaTxt} ${formatFecha(turno.fecha)}${horaTxt ? ` a las ${horaTxt} hs` : ""}` : "";

  async function responder(nuevo) {
    setFase("guardando");
    try {
      const { error } = await supabase.from("turnos").update({ estado: nuevo }).eq("id", turno.id);
      if (error) throw error;
      const quien = `${pac.nombre} ${pac.apellido}`.trim() || "Paciente";
      await logAuditoria("Paciente (link WhatsApp)", "EDITAR", "turnos",
        `${quien} ${nuevo === "confirmado" ? "confirmó" : "canceló"} su turno del ${formatFecha(turno.fecha)} ${horaTxt} hs`,
        { estado: turno.estado }, { estado: nuevo });
      if (nuevo === "cancelado") {
        // La cancelación queda como evolución en la historia clínica del paciente (no en recordatorios)
        const entrada = {
          id: uid(), fecha: hoyLocal(), tipo: "Turno cancelado", profesional: "",
          descripcion: `El paciente canceló su turno del ${diaTxt} ${formatFecha(turno.fecha)}${horaTxt ? ` ${horaTxt} hs` : ""} desde el link del recordatorio de WhatsApp. El horario quedó libre.`,
        };
        let okHC = false;
        try {
          const { data: pd } = await supabase.from("pacientes").select("historia").eq("id", turno.paciente_id).maybeSingle();
          if (pd) {
            const historia = [...(Array.isArray(pd.historia) ? pd.historia : []), entrada];
            const { error: eh } = await supabase.from("pacientes").update({ historia }).eq("id", turno.paciente_id);
            okHC = !eh;
          }
        } catch (e) { console.error(e); }
        if (!okHC) {
          // Respaldo: si no se pudo escribir la historia, avisar al equipo para no perder la cancelación
          await supabase.from("recordatorios").insert({
            titulo: `❌ ${quien} canceló su turno del ${formatFecha(turno.fecha)} ${horaTxt} hs`,
            fecha: hoyLocal(), hora: "09:00", tipo: "seguimiento", paciente_id: turno.paciente_id,
            descripcion: "Cancelado por el paciente desde el link del recordatorio de WhatsApp. El horario quedó libre.",
            completado: false, momento: "antes",
          });
        }
      }
      setTurno(t => ({ ...t, estado: nuevo }));
      setResultado(nuevo);
      setPreguntaCancelar(false);
      setFase("listo");
    } catch (e) { console.error(e); setFase("error"); }
  }

  const caja = { background: "#fff", borderRadius: 16, padding: "28px 22px", maxWidth: 420, width: "100%", boxShadow: "0 8px 30px rgba(0,0,0,0.08)", textAlign: "center", boxSizing: "border-box" };
  const btnGrande = { width: "100%", padding: "15px 18px", borderRadius: 12, fontSize: 16, fontWeight: 700, cursor: "pointer", border: "none" };
  const texto = { fontSize: 15, color: "#374151", lineHeight: 1.5, margin: "0 0 8px" };
  const escribinos = <p style={{ ...texto, fontSize: 13, color: "#6B7280", marginTop: 14 }}>Ante cualquier duda, respondé el mensaje de WhatsApp y te ayudamos.</p>;

  let contenido;
  if (fase === "cargando") {
    contenido = <p style={texto}>Cargando tu turno…</p>;
  } else if (fase === "invalido") {
    contenido = <>
      <div style={{ fontSize: 40, marginBottom: 8 }}>🔗</div>
      <p style={texto}>Este link no es válido o el turno fue modificado.</p>
      {escribinos}
    </>;
  } else if (fase === "error") {
    contenido = <>
      <div style={{ fontSize: 40, marginBottom: 8 }}>⚠️</div>
      <p style={texto}>No pudimos procesar tu respuesta. Probá de nuevo en unos minutos.</p>
      {escribinos}
    </>;
  } else if (resultado === "confirmado") {
    contenido = <>
      <div style={{ fontSize: 48, marginBottom: 8 }}>✅</div>
      <h2 style={{ fontSize: 20, color: "#065F46", margin: "0 0 10px" }}>¡Listo{pac.nombre ? `, ${pac.nombre}` : ""}! Tu turno está confirmado</h2>
      <p style={texto}>Te esperamos el <b>{cuando}</b> en Ituzaingó 1934 Of. 1.</p>
    </>;
  } else if (resultado === "cancelado") {
    contenido = <>
      <div style={{ fontSize: 48, marginBottom: 8 }}>👋</div>
      <h2 style={{ fontSize: 20, color: "#1a1a2e", margin: "0 0 10px" }}>Tu turno fue cancelado</h2>
      <p style={texto}>Gracias por avisarnos. Si querés reprogramarlo, escribinos por WhatsApp.</p>
    </>;
  } else if (turno.fecha < hoyLocal()) {
    contenido = <><p style={texto}>Este turno ({cuando}) ya pasó.</p>{escribinos}</>;
  } else if (turno.estado === "cancelado" || turno.estado === "suspendido") {
    contenido = <>
      <p style={texto}>El turno del <b>{cuando}</b> ya figura cancelado.</p>
      <p style={texto}>Si querés un nuevo turno, escribinos por WhatsApp.</p>
    </>;
  } else if (turno.estado !== "pendiente" && turno.estado !== "confirmado") {
    contenido = <><p style={texto}>Este turno ya no se puede modificar desde acá.</p>{escribinos}</>;
  } else {
    const yaConfirmado = turno.estado === "confirmado";
    contenido = <>
      <h2 style={{ fontSize: 20, color: "#1a1a2e", margin: "0 0 14px" }}>Hola{pac.nombre ? ` ${pac.nombre}` : ""} 👋</h2>
      <p style={texto}>Tenés turno el</p>
      <div style={{ background: "#F0F7F7", borderRadius: 12, padding: "14px 12px", margin: "6px 0 14px" }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: "#1a6b6b", textTransform: "capitalize" }}>{diaTxt} {formatFecha(turno.fecha)}</div>
        {horaTxt && <div style={{ fontSize: 26, fontWeight: 800, color: "#1a6b6b" }}>{horaTxt} hs</div>}
        <div style={{ fontSize: 13, color: "#4B5563", marginTop: 4 }}>📍 Ituzaingó 1934 Of. 1, Rosario</div>
      </div>
      {preguntaCancelar ? (
        <>
          <p style={{ ...texto, fontWeight: 700 }}>¿Seguro que querés cancelar tu turno?</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <button disabled={fase === "guardando"} onClick={() => responder("cancelado")} style={{ ...btnGrande, background: "#DC2626", color: "#fff" }}>
              {fase === "guardando" ? "Guardando…" : "Sí, cancelar turno"}
            </button>
            <button disabled={fase === "guardando"} onClick={() => setPreguntaCancelar(false)} style={{ ...btnGrande, background: "#F3F4F6", color: "#374151" }}>Volver</button>
          </div>
        </>
      ) : (
        <>
          {yaConfirmado && <p style={{ ...texto, color: "#065F46", fontWeight: 700 }}>✅ Ya confirmaste este turno</p>}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            {!yaConfirmado && (
              <button disabled={fase === "guardando"} onClick={() => responder("confirmado")} style={{ ...btnGrande, background: "linear-gradient(135deg, #1a6b6b, #145555)", color: "#fff" }}>
                {fase === "guardando" ? "Guardando…" : "✅ Confirmo mi turno"}
              </button>
            )}
            <button disabled={fase === "guardando"} onClick={() => setPreguntaCancelar(true)} style={{ ...btnGrande, background: "#fff", color: "#DC2626", border: "2px solid #FCA5A5" }}>
              ❌ No puedo ir, cancelar
            </button>
          </div>
        </>
      )}
    </>;
  }

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(160deg, #F0F7F7, #FFFFFF)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 20, fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", boxSizing: "border-box" }}>
      <img src="/logo-sonara.png" alt="Sonara Audiología" style={{ height: 64, objectFit: "contain", marginBottom: 20 }} />
      <div style={caja}>{contenido}</div>
    </div>
  );
}

export default function App() {
  // Link público de confirmación de turno: se muestra sin pedir login
  const params = new URLSearchParams(window.location.search);
  const turnoPublico = params.get("turno");
  if (turnoPublico) return <ErrorBoundary><ConfirmarTurnoPublico turnoId={turnoPublico} firma={params.get("k") || ""} /></ErrorBoundary>;
  return <ErrorBoundary><AppInner /></ErrorBoundary>;
}
