// ============================================================
// SOBRETIEMPO-EXPORT-CORREO.JS — Redacción de los correos de Sobretiempo
// ============================================================
// Genera el texto (HTML con estilos inline) de:
//   · Etapa 1: "Solicitud de autorización de horas de sobretiempo"
//   · Etapa 2: "Solicitud de descanso compensatorio" — reproduce el modelo
//     real: título, saludo, párrafo con el motivo y DOS tablas lado a lado
//     (HORAS SOBRETIEMPO / DESCANSO COMPENSATORIO) con fila de total.
// La vista previa, la edición, los adjuntos, «Copiar todo» y el envío
// directo con la cuenta corporativa los resuelve el modal único
// js/core/correo-modal.js (el mismo que usan Horario y Descanso médico).
// ============================================================

window.SobretiempoExportCorreo = (function() {
    const M = window.SobretiempoModel;

    function escHTML(v) {
        return String(v === undefined || v === null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // Nombre "limpio" (sin el "(ID: ...)" que a veces ya trae
    // formatearPersonalSeleccionado) + encabezado con ID aparte.
    // "tratamiento" (Sr./Sra.) sale del campo SEXO del personal,
    // igual que en el modelo real ("al Sr. Eduardo...").
    function nombreYEncabezado(personal) {
        const nombreCompleto = window.formatearPersonalSeleccionado
            ? window.formatearPersonalSeleccionado(personal)
            : (personal?.NOMBRES ? `${personal.NOMBRES} ${personal.APELLIDOS || ''}`.trim() : '');
        const nombre = String(nombreCompleto || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const sexo = window.sexoPersona(personal);
        const tratamiento = sexo === 'femenino' ? 'Sra.' : (sexo === 'masculino' ? 'Sr.' : '');
        return { nombre, id: personal?.ID_PERSONAL || '', cargo: personal?.CARGO || '', tratamiento };
    }

    // Suma de horas de un arreglo de filas con campo "horas" (decimal).
    function sumarHoras(filas, campo) {
        return (filas || []).reduce((acc, f) => acc + (parseFloat(f[campo]) || 0), 0);
    }

    // ---- Filas de la tabla "HORAS SOBRETIEMPO" (a partir de las
    // selecciones tomadas del banco de horas) ----
    function filasSobretiempo(selecciones) {
        return (selecciones || []).slice().sort((a, b) => String(a.FECHA_SOBRETIEMPO).localeCompare(String(b.FECHA_SOBRETIEMPO)));
    }

    // ---- Estilos compartidos (inline, para que Outlook/Gmail los
    // conserven al pegar — igual criterio que horario-export-correo) ----
    const F = "font-family:Calibri,Arial,sans-serif;font-size:14px;color:#32363A;background:#FFFFFF;";
    const AJUSTE_TEXTO = 'word-break:break-word;overflow-wrap:break-word;';
    const BORDE = '1px solid #BFC8D1';
    const AMARILLO = '#D1E8FA';

    function celdaEstilo(extra) {
        return `${F}padding:4px 10px;border:${BORDE};vertical-align:middle;box-sizing:border-box;white-space:nowrap;${extra || ''}`;
    }

    // Arma UNA de las dos tablas (encabezado + filas + fila de total
    // resaltada en amarillo, igual que el modelo real).
    function tablaHTML(titulo, filas) {
        const th = celdaEstilo('font-weight:bold;text-align:center;');
        const tdCentro = celdaEstilo('text-align:center;');
        const tdDia = celdaEstilo('text-align:left;');
        const total = filas.reduce((acc, f) => acc + (parseFloat(f.horas) || 0), 0);

        const filasHTML = filas.map(f => `
<tr>
<td style="${tdDia}">${escHTML(f.dia)}</td>
<td style="${tdCentro}">${escHTML(f.inicio)}</td>
<td style="${tdCentro}">${escHTML(f.fin)}</td>
<td style="${tdCentro}">${escHTML(M.horasDecimalATextoHM(f.horas))}</td>
</tr>`).join('');

        return `
<table cellspacing="0" cellpadding="0" style="background:#FFFFFF;border-collapse:collapse;">
<tr><td colspan="4" style="${F}font-weight:bold;padding:0 0 4px 0;border:none;">${escHTML(titulo)}</td></tr>
<tr>
<td style="${th}">DÍA</td><td style="${th}">INICIO</td><td style="${th}">FIN</td><td style="${th}">TOTAL</td>
</tr>
${filasHTML}
<tr>
<td style="${celdaEstilo('border:none;')}"></td>
<td style="${celdaEstilo('border:none;')}"></td>
<td style="${celdaEstilo('border:none;')}"></td>
<td style="${celdaEstilo(`background-color:${AMARILLO};text-align:center;font-weight:bold;`)}">${escHTML(M.horasDecimalATextoHM(total))}</td>
</tr>
</table>`;
    }

    // Construye los datos ya listos para pintar (día en texto,
    // inicio/fin, horas decimales) a partir de lo que trae el
    // objeto "descanso" armado en sobretiempo.js.
    function armarFilas(descanso) {
        const filasSt = filasSobretiempo(descanso.selecciones).map(s => ({
            dia: M.diaSemanaYFechaTexto(s.FECHA_SOBRETIEMPO),
            inicio: s.HORA_INICIO || '',
            fin: s.HORA_FIN || '',
            horas: s.HORAS_A_UTILIZAR
        }));
        const filasDescanso = (descanso.fechasDescanso || []).map(f => ({
            dia: M.diaSemanaYFechaTexto(f.fecha),
            inicio: f.horaInicio || '',
            fin: f.horaFin || '',
            horas: f.horas || 0
        }));
        return { filasSt, filasDescanso };
    }

    // ---------- ETAPA 1: solicitud de autorización de horas de sobretiempo ----------
    // d = { tipo:'autorizacion', personal, idSolicitud, justificacion, saludo }
    function esAutorizacion(d) { return d && d.tipo === 'autorizacion'; }
    // "Nombres Apellidos" (como se escribe en un oficio); si faltan los campos, el nombre estándar.
    function nombreNatural(personal) {
        const n = [personal?.NOMBRES, personal?.APE_PATERNO, personal?.APE_MATERNO].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        return n || nombreYEncabezado(personal).nombre;
    }
    // v153: el correo de primera generación lleva, dentro del cuerpo, la tabla con los días y las horas de
    // sobretiempo solicitadas (icono de reloj en el título). Solo afecta a la generación, no al descanso.
    function filasAutorizacion(d) {
        return (d.fechas || []).slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).map(f => ({
            dia: M.diaSemanaYFechaTexto(f.fecha), inicio: f.horaInicio || '', fin: f.horaFin || '', horas: parseFloat(f.horas) || 0
        }));
    }
    function partesAutorizacion(d) {
        const { cargo } = nombreYEncabezado(d.personal), nombre = nombreNatural(d.personal);
        const sexo = window.sexoPersona(d.personal);
        const art = sexo === 'femenino' ? 'la' : 'el';
        const trat = sexo === 'femenino' ? 'Sra.' : (sexo === 'masculino' ? 'Sr.' : '');   // según el campo SEXO de la base de personal
        const idp = d.personal?.ID_PERSONAL ? ` (${d.personal.ID_PERSONAL})` : '';
        const rol = String(cargo || '').trim().toLowerCase() || 'colaborador';
        const saludo = (d.saludo || '').trim() || 'Estimado [nombre del responsable]';
        const justif = String(d.justificacion || '').trim().replace(/[.\s]+$/, '');
        const antes = [
            `${saludo.replace(/:\s*$/, '')}:`,
            'De mi mayor consideración:',
            `Reciba un cordial saludo. Mediante la presente, solicito se considere la autorización de horas de sobretiempo para ${art} ${rol} ${trat ? trat + ' ' : ''}${nombre}${idp}.`,
            justif ? `La presente solicitud se sustenta en lo siguiente: ${justif}.` : ''
        ].filter(Boolean);
        if (filasAutorizacion(d).length) antes.push('Los días y las horas de sobretiempo solicitados son los siguientes:');
        const despues = [
            'En ese sentido, las horas de sobretiempo permitirán mantener la adecuada atención de los requerimientos operativos del laboratorio y asegurar la continuidad de las actividades programadas sin afectar el servicio brindado.',
            'Agradezco de antemano la atención prestada.',
            'Atentamente,'
        ];
        return { antes, despues };
    }
    function tablaAutorizacionHTML(d) {
        const filas = filasAutorizacion(d);
        if (!filas.length) return '';
        const th = celdaEstilo('font-weight:bold;text-align:center;background-color:#F1F5F9;');
        const tdC = celdaEstilo('text-align:center;'), tdD = celdaEstilo('text-align:left;');
        const total = filas.reduce((a, f) => a + f.horas, 0);
        const cuerpo = filas.map(f => `
<tr>
<td style="${tdD}">${escHTML(f.dia)}</td><td style="${tdC}">${escHTML(f.inicio)}</td><td style="${tdC}">${escHTML(f.fin)}</td><td style="${tdC}">${escHTML(M.horasDecimalATextoHM(f.horas))}</td>
</tr>`).join('');
        return `
<table cellspacing="0" cellpadding="0" style="background:#FFFFFF;border-collapse:collapse;margin:0 0 14px 0;">
<tr><td colspan="4" style="${F}font-weight:bold;padding:0 0 4px 0;border:none;">&#128339; HORAS DE SOBRETIEMPO A GENERAR</td></tr>
<tr><td style="${th}">DÍA</td><td style="${th}">INICIO</td><td style="${th}">FIN</td><td style="${th}">TOTAL</td></tr>${cuerpo}
<tr>
<td style="${celdaEstilo('border:none;')}"></td><td style="${celdaEstilo('border:none;')}"></td><td style="${celdaEstilo('border:none;text-align:right;font-weight:bold;')}">TOTAL</td>
<td style="${celdaEstilo(`background-color:${AMARILLO};text-align:center;font-weight:bold;`)}">${escHTML(M.horasDecimalATextoHM(total))}</td>
</tr>
</table>`;
    }
    function tablaAutorizacionTexto(d) {
        const filas = filasAutorizacion(d);
        if (!filas.length) return '';
        const total = filas.reduce((a, f) => a + f.horas, 0);
        return '🕓 HORAS DE SOBRETIEMPO A GENERAR\n' + filas.map(f => `- ${f.dia}${f.inicio && f.fin ? ' | ' + f.inicio + ' - ' + f.fin : ''} | ${M.horasDecimalATextoHM(f.horas)}`).join('\n') + `\nTOTAL: ${M.horasDecimalATextoHM(total)}`;
    }
    function generarHTMLAutorizacion(d) {
        const p = partesAutorizacion(d), par = t => `<p style="margin:0 0 12px 0;">${escHTML(t)}</p>`;
        return `<div style="${F}${AJUSTE_TEXTO}">${p.antes.map(par).join('')}${tablaAutorizacionHTML(d)}${p.despues.map(par).join('')}</div>`;
    }
    function asuntoAutorizacion(d) {
        // Asunto oficial del procedimiento INS-DRH-P-30 (paso 3): ..._NOMBRE Y APELLIDO_ID
        const id = String(d.personal?.ID_PERSONAL || '').trim();
        return `SOLICITUD DE AUTORIZACIÓN DE TRABAJO EN SOBRETIEMPO FERIADO Y DESCANSO SEMANAL OBLIGATORIO_${nombreNatural(d.personal).toUpperCase()}_${id}`;
    }

    // ---- Resumen del sobretiempo de origen (v142) ----
    // Ya no se arma una tabla "HORAS SOBRETIEMPO" (mostraba solo la parte tomada y parecía una mala suma).
    // En su lugar, un párrafo: total generado (por fecha de origen) y cuánto se toma para el descanso.
    function horasGeneradasDe(s) {
        if (s.HORAS_GENERADAS !== undefined && s.HORAS_GENERADAS !== '') return parseFloat(s.HORAS_GENERADAS) || 0;
        const banco = window.sobretiempoBancoActual || [];
        const b = banco.find(x => String(x.ID_SOLICITUD_ORIGEN) === String(s.ID_SOLICITUD_ORIGEN) && String(x.FECHA_SOBRETIEMPO) === String(s.FECHA_SOBRETIEMPO));
        if (b) return parseFloat(b.HORAS_GENERADAS) || 0;
        // Último recurso: diferencia entre inicio y fin de la fecha de origen.
        const ini = M.horaAMinutos ? M.horaAMinutos(s.HORA_INICIO) : null, fin = M.horaAMinutos ? M.horaAMinutos(s.HORA_FIN) : null;
        return (ini != null && fin != null && fin > ini) ? (fin - ini) / 60 : (parseFloat(s.HORAS_A_UTILIZAR) || 0);
    }
    function resumenOrigen(descanso, filasDescanso) {
        const vistos = new Set(), partes = [];
        let generadas = 0;
        filasSobretiempo(descanso.selecciones).forEach(s => {
            const k = s.ID_SOLICITUD_ORIGEN + '|' + s.FECHA_SOBRETIEMPO;
            if (vistos.has(k)) return;
            vistos.add(k);
            generadas += horasGeneradasDe(s);
            const dia = M.diaSemanaYFechaTexto(s.FECHA_SOBRETIEMPO);
            partes.push(s.HORA_INICIO && s.HORA_FIN ? `${dia}, de ${s.HORA_INICIO} a ${s.HORA_FIN}` : dia);
        });
        const usadas = filasDescanso.reduce((a, f) => a + (parseFloat(f.horas) || 0), 0);
        return { generadas, usadas, detalle: partes.join('; ') };
    }
    function parrafoResumen(descanso, filasDescanso) {
        const r = resumenOrigen(descanso, filasDescanso);
        if (!r.detalle) return null;
        const f = M.horasDecimalATextoHM;
        const sexo = window.sexoPersona(descanso.personal);
        const sujeto = sexo === 'femenino' ? 'La trabajadora' : (sexo === 'masculino' ? 'El trabajador' : 'La persona solicitante');
        const parteTomada = (r.usadas >= r.generadas - 0.0001)
            ? `las cuales se toman en su totalidad`
            : `de las cuales se toman <b>${f(r.usadas)} horas</b>`;
        return {
            html: `${sujeto} ha generado un total de <b>${f(r.generadas)} horas</b> de sobretiempo (${escHTML(r.detalle)}), ${parteTomada} para el descanso compensatorio, distribuidas de la siguiente manera:`,
            texto: `${sujeto} ha generado un total de ${f(r.generadas)} horas de sobretiempo (${r.detalle}), ${r.usadas >= r.generadas - 0.0001 ? 'las cuales se toman en su totalidad' : `de las cuales se toman ${f(r.usadas)} horas`} para el descanso compensatorio, distribuidas de la siguiente manera:`
        };
    }

    function generarHTML(descanso) {
        if (esAutorizacion(descanso)) return generarHTMLAutorizacion(descanso);
        const { nombre, id, tratamiento } = nombreYEncabezado(descanso.personal);
        const { filasDescanso } = armarFilas(descanso);
        const encabezadoNombre = `${nombre} (ID: ${id})`;
        const destinatario = (descanso.destinatario || '').trim() || '[Nombre del responsable]';
        const motivo = (descanso.observaciones || '').trim();
        const datosPersona = `${tratamiento ? escHTML(tratamiento) + ' ' : ''}${escHTML(`${nombre} (${id})`)}`;
        const conector = tratamiento === 'Sra.' ? 'a la' : (tratamiento ? 'al' : 'a'); // "al Sr./Sra. X" vs "a X" si no hay SEXO cargado

        const resumen = parrafoResumen(descanso, filasDescanso);
        const textoAntes = `
<div style="${F}${AJUSTE_TEXTO}">
<p style="margin:0 0 8px 0;">Estimado ${escHTML(destinatario)}:</p>
<p style="margin:0 0 8px 0;">De mi mayor consideración, reciba un cordial saludo.</p>
<p style="margin:0 0 12px 0;">Mediante la presente, se solicita considerar el otorgamiento de descanso compensatorio ${conector} ${datosPersona}${motivo ? `, ${escHTML(motivo)}` : ''}.</p>
${resumen ? `<p style="margin:0 0 12px 0;">${resumen.html}</p>` : ''}
</div>`;

        const tablas = `
<table cellspacing="0" cellpadding="0" style="background:#FFFFFF;border-collapse:collapse;margin-bottom:8px;">
<tr>
<td style="background:#FFFFFF;vertical-align:top;padding:0;">${tablaHTML('DESCANSO COMPENSATORIO', filasDescanso)}</td>
</tr>
</table>`;

        const textoDespues = `
<div style="${F}${AJUSTE_TEXTO}">
<p style="margin:8px 0 4px 0;">Se adjunta el formato de Solicitud de Compensación (INS-DRH-F-31.01) y las evidencias y autorizaciones correspondientes para su consideración.</p>
<p style="margin:8px 0 4px 0;">Sin otro particular, quedo de usted.</p>
<p style="margin:0;">Saludos cordiales.</p>
</div>`;

        return `${textoAntes}${tablas}${textoDespues}`.trim();
    }

    // Versión en texto plano (respaldo si el cliente de correo no
    // acepta HTML al pegar), columnas separadas por tabulador.
    function generarTextoPlano(descanso) {
        if (esAutorizacion(descanso)) {
            const p = partesAutorizacion(descanso), tb = tablaAutorizacionTexto(descanso);
            return p.antes.join('\n\n') + (tb ? '\n\n' + tb : '') + '\n\n' + p.despues.join('\n\n');
        }
        const { nombre, id, tratamiento } = nombreYEncabezado(descanso.personal);
        const { filasDescanso } = armarFilas(descanso);
        const destinatario = (descanso.destinatario || '').trim() || '[Nombre del responsable]';
        const motivo = (descanso.observaciones || '').trim();
        const datosPersona = `${tratamiento ? tratamiento + ' ' : ''}${nombre} (${id})`;
        const conector = tratamiento === 'Sra.' ? 'a la' : (tratamiento ? 'al' : 'a');

        function bloqueTabla(titulo, filas) {
            let t = `${titulo}\nDÍA\tINICIO\tFIN\tTOTAL\n`;
            let total = 0;
            filas.forEach(f => {
                total += parseFloat(f.horas) || 0;
                t += `${f.dia}\t${f.inicio}\t${f.fin}\t${M.horasDecimalATextoHM(f.horas)}\n`;
            });
            t += `\t\t\t${M.horasDecimalATextoHM(total)} (TOTAL)\n`;
            return t;
        }

        let t = `Estimado ${destinatario}:\n\n`;
        t += 'De mi mayor consideración, reciba un cordial saludo.\n';
        t += `Mediante la presente, se solicita considerar el otorgamiento de descanso compensatorio ${conector} ${datosPersona}${motivo ? `, ${motivo}` : ''}.\n\n`;
        const resumen = parrafoResumen(descanso, filasDescanso);
        if (resumen) t += resumen.texto + '\n\n';
        t += bloqueTabla('DESCANSO COMPENSATORIO', filasDescanso) + '\n';
        t += 'Se adjunta el formato de Solicitud de Compensación (INS-DRH-F-31.01) y las evidencias y autorizaciones correspondientes para su consideración.\n';
        t += 'Sin otro particular, quedo de usted.\n';
        t += 'Saludos cordiales.\n';
        return t;
    }

    // ---- Asunto ----
    function asunto(descanso) {
        if (esAutorizacion(descanso)) return asuntoAutorizacion(descanso);
        // Asunto oficial del procedimiento INS-DRH-P-31 (actividad 6): ..._NOMBRE Y APELLIDO_ID
        const idp = String(descanso.personal?.ID_PERSONAL || '').trim();
        return `SOLICITUD DE COMPENSACIÓN DE TRABAJO EN SOBRETIEMPO, FERIADO Y DESCANSO SEMANAL OBLIGATORIO_${nombreNatural(descanso.personal).toUpperCase()}_${idp}`;
    }

    return { generarHTML, generarTextoPlano, asunto, esAutorizacion };
})();

// ============================================================
// Apertura del modal único de correo (js/core/correo-modal.js)
// ============================================================
const ST_LS_SALUDO = 'ogl_sobretiempo_aut_saludo';
function stLsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function stLsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

// IDs de las solicitudes de sobretiempo (etapa 1) de las que sale el descanso compensatorio.
function stIdsSolicitudesOrigen(descanso) {
    if (descanso && descanso.tipo === 'autorizacion') return descanso.idSolicitud ? [String(descanso.idSolicitud)] : [];
    const ids = (descanso.selecciones || []).map(x => String(x.ID_SOLICITUD_ORIGEN || '').trim()).filter(Boolean);
    return Array.from(new Set(ids));
}

// Genera (en el backend, desde la plantilla oficial) el Excel de cada solicitud de etapa 1
// y lo devuelve como adjuntos. Si alguno falla, devuelve { fallos } para que el usuario decida.
async function stGenerarExcelsEtapa1(descanso) {
    const ids = stIdsSolicitudesOrigen(descanso), out = [], fallos = [];
    for (const id of ids) {
        try {
            const r = await window.AUTH.request(window.API_URL + '?action=generarSobretiempoXLSX&idSolicitud=' + encodeURIComponent(id));
            if (!r.success || !r.data || !r.data.base64) { fallos.push(`${id}: ${(r && r.message) || 'sin respuesta'}`); continue; }
            const mime = r.data.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
            out.push({ name: r.data.filename || `Sobretiempo_${id}.xlsx`, type: mime, dataUrl: `data:${mime};base64,${r.data.base64}`, size: Math.round(r.data.base64.length * 0.75) });
        } catch (e) { fallos.push(`${id}: ${e.message || 'error de conexión'}`); }
    }
    return { archivos: out, fallos, total: ids.length };
}

window.abrirModalCorreoSobretiempo = function(descanso) {
    if (!descanso || !descanso.personal) return;
    const E = window.SobretiempoExportCorreo, esAut = E.esAutorizacion(descanso);
    if (esAut && !descanso.saludo) descanso.saludo = stLsGet(ST_LS_SALUDO);
    const ids = stIdsSolicitudesOrigen(descanso);

    window.CorreoModal.abrir({
        clave: 'sobretiempo',
        claveLegacy: { para: 'ogl_sobretiempo_correo_para', cc: 'ogl_sobretiempo_correo_cc' },
        titulo: esAut ? 'Solicitud de autorización de horas de sobretiempo' : 'Solicitud de descanso compensatorio',
        // Para: por defecto, el correo institucional del personal involucrado (si no lo tiene, el último destinatario usado)
        // Etapa 1: destinatarios oficiales del paso 3 del P-30; descanso: correo institucional del personal
        paraInicial: 'remuneraciones@upao.edu.pe; control.asistencia.admi@upao.edu.pe',   // destinatarios oficiales de P-30 (paso 3) y P-31 (actividad 6)
        asunto: E.asunto(descanso),
        html: E.generarHTML(descanso),
        textoPlano: () => E.generarTextoPlano(descanso),
        // Etapa 1: saludo con el nombre y cargo de quien autoriza (se recuerda para la próxima vez)
        extras: esAut ? (cont, api) => {
            cont.innerHTML = `<div class="form-group" style="margin-bottom:12px;">
                <label>Saludo: nombre y cargo de quien autoriza (se recuerda para la próxima vez)</label>
                <input type="text" id="stCorreoSaludo" placeholder="Ej. Estimado Ing. Genaro Pajuelo"></div>`;
            const inp = cont.querySelector('#stCorreoSaludo');
            inp.value = descanso.saludo || '';
            inp.addEventListener('input', () => { descanso.saludo = inp.value; api.setHTML(E.generarHTML(descanso)); });
        } : null,
        adjuntosAuto: [...(esAut ? [] : [{
            id: 'formatoF3101',
            etiqueta: 'Adjuntar el formato INS-DRH-F-31.01 (Solicitud de compensación) con la Sección I llena',
            etiquetaCorta: 'formato F-31.01',
            cantidad: 1, marcado: true,
            generar: async () => {
                const r = await window.SobretiempoDescansoXLSX.generar({ personal: descanso.personal, fechas: descanso.fechasDescanso || [], id: descanso.idSolicitudDescanso });
                if (!r) return { archivos: [], fallos: ['No se pudo generar el formato F-31.01'], total: 1 };
                return { archivos: [{ name: r.filename, type: r.mimeType, dataUrl: `data:${r.mimeType};base64,${r.base64}`, size: Math.round(r.base64.length * 0.75) }], fallos: [], total: 1 };
            }
        }]), {
            id: 'excelEtapa1',
            etiqueta: ids.length ? `Adjuntar el formato Excel de sobretiempo de la etapa 1 (${ids.length} solicitud${ids.length === 1 ? '' : 'es'}: ${ids.join(', ')})` : 'No hay solicitudes de sobretiempo de origen para adjuntar',
            etiquetaCorta: 'formato(s) Excel de sobretiempo',
            cantidad: ids.length,
            generar: () => stGenerarExcelsEtapa1(descanso)
        }],
        alEnviar: () => { if (esAut && descanso.saludo) stLsSet(ST_LS_SALUDO, descanso.saludo); }
    });
};
