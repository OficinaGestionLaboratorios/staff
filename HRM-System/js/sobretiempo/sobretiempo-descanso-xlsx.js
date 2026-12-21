// ============================================================
// SOBRETIEMPO-DESCANSO-XLSX.JS — Formato INS-DRH-F-31.01
// "Solicitud de Compensación de Trabajo en sobretiempo, feriado y descanso semanal obligatorio"
// (Anexo 01 del procedimiento INS-DRH-P-31). Se llena en el navegador a partir de la plantilla oficial
// en templates/ (conserva logo, bordes y estilos) con los datos de la solicitud de descanso del banco de horas.
// Solo se llena la SECCIÓN I (trabajador). Las secciones II y III las completan Control de Asistencia y SRYBS.
// ============================================================
window.SobretiempoDescansoXLSX = (function() {
    // La plantilla y su mapa de celdas viven en templates/ (ya no van incrustadas en el JS).
    // Para actualizar el formato: reemplazar el .xlsx y, si cambian las celdas, editar el .mapa.json.
    const RUTA_MAPA = 'templates/INS-DRH-F-31.01_Solicitud_compensacion.mapa.json?v=1';
    let _cache = null;   // { mapa, bytes } — se descarga una sola vez por sesión

    async function cargarPlantilla() {
        if (_cache) return _cache;
        const rm = await fetch(RUTA_MAPA);
        if (!rm.ok) throw new Error('No se pudo leer el mapa de celdas (' + rm.status + ')');
        const mapa = await rm.json();
        const rp = await fetch(mapa.archivo + '?v=' + encodeURIComponent(mapa.version));
        if (!rp.ok) throw new Error('No se pudo leer la plantilla (' + rp.status + ')');
        _cache = { mapa, bytes: await rp.arrayBuffer() };
        return _cache;
    }

    const xmlEsc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fechaDMA = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || ''); };

    // Escribe un texto en una celda existente (conserva su estilo). Devuelve el XML modificado.
    function ponerCelda(xml, ref, texto) {
        const re = new RegExp('<c r="' + ref + '"([^>]*?)(/>|>.*?</c>)', 's');
        if (!re.test(xml)) return xml;
        return xml.replace(re, (m, attrs) => {
            attrs = attrs.replace(/\s+t="[^"]*"/, '');
            return `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(texto)}</t></is></c>`;
        });
    }

    function nombreTrabajador(p) {
        const n = window.formatearPersonalSeleccionado ? window.formatearPersonalSeleccionado(p) : [p?.NOMBRES, p?.APELLIDOS].filter(Boolean).join(' ');
        return String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    }

    // d = { personal, fechas:[{fecha, horaInicio, horaFin, horas}], id (opcional, para el nombre del archivo) }
    async function generar(d) {
        if (!window.JSZip) { window.toast('⚠️ No se pudo cargar JSZip. Revisa tu conexión.', 'warning'); return false; }
        const fechas = (d.fechas || []).slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        if (!d.personal || !fechas.length) { window.toast('⚠️ Faltan datos del descanso para llenar el formato', 'warning'); return false; }
        try {
            const { mapa, bytes } = await cargarPlantilla();
            const zip = await window.JSZip.loadAsync(bytes);
            const ruta = mapa.hoja;
            // Guarda contra plantillas editadas o reemplazadas por error: si faltan los rótulos
            // esperados, no se escribe nada (evita llenar celdas equivocadas en silencio).
            const textos = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
            const faltan = (mapa.textosEsperados || []).filter(t => !textos.includes(t));
            if (faltan.length) throw new Error('La plantilla no coincide con el mapa; faltan: ' + faltan.join(', '));
            const C = mapa.celdas, FILAS_FECHAS = mapa.filasFechas, K = mapa.columnasFecha;
            let xml = await zip.file(ruta).async('string');
            const dep = window.SobretiempoUI && window.SobretiempoUI.dependenciaPorDefecto ? window.SobretiempoUI.dependenciaPorDefecto() : '';
            xml = ponerCelda(xml, C.trabajador, nombreTrabajador(d.personal));
            xml = ponerCelda(xml, C.idPersonal, d.personal.ID_PERSONAL || '');
            xml = ponerCelda(xml, C.dependencia, dep);
            fechas.slice(0, FILAS_FECHAS.length).forEach((f, i) => {
                const r = FILAS_FECHAS[i];
                xml = ponerCelda(xml, K.fecha + r, fechaDMA(f.fecha));
                xml = ponerCelda(xml, K.horaInicio + r, f.horaInicio || '');
                xml = ponerCelda(xml, K.horaFin + r, f.horaFin || '');
                xml = ponerCelda(xml, K.horas + r, window.horasHM(f.horas || 0) + ' h');
            });
            const total = fechas.reduce((a, f) => a + (parseFloat(f.horas) || 0), 0);
            xml = ponerCelda(xml, C.totalHoras, window.horasHM(total) + ' h');
            zip.file(ruta, xml);
            const base64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
            const limpio = nombreTrabajador(d.personal).replace(/[^\w\-À-ÿ]+/g, '_');
            const filename = `INS-DRH-F-31.01_Solicitud_de_descanso${d.id ? '_' + d.id : ''}_${limpio}.xlsx`;
            return { filename, base64, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', excedeFilas: fechas.length > FILAS_FECHAS.length };
        } catch (e) {
            console.error(e); window.toast('❌ No se pudo generar el formato F-31.01 (' + (e && e.message ? e.message : 'error') + ')', 'error'); return false;
        }
    }

    // Genera y descarga el formato.
    async function descargar(d) {
        const r = await generar(d);
        if (!r) return false;
        window.descargarArchivoBinario(r.filename, r.base64, r.mimeType);
        window.toast(r.excedeFilas
            ? '📥 Formato F-31.01 generado. Ojo: el formato admite 6 fechas; las demás están en el correo'
            : '📥 Formato F-31.01 generado — Sección I lista para imprimir y firmar', r.excedeFilas ? 'warning' : 'success');
        return true;
    }
    return { generar, descargar };
})();
