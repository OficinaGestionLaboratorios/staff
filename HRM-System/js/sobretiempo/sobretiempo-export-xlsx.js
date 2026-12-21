
// ============================================================
// SOBRETIEMPO-EXPORT-XLSX.JS — Descarga el "FORMATO DE SOLICITUD DE
// AUTORIZACIÓN DE TRABAJO EN SOBRETIEMPO, FERIADO Y DESCANSO SEMANAL
// OBLIGATORIO" (código INS-DRH-F-30.01, Anexo 01 del procedimiento
// INS-DRH-P-30).
// ============================================================
// v160: el formato ya NO se arma en Drive. La plantilla oficial vive en
// templates/INS-DRH-F-30.01_Solicitud_autorizacion.xlsx (con su mapa de celdas en .mapa.json) y se
// llena aquí, en el navegador, igual que el F-31.01. El backend (datosFormatoSobretiempo) solo
// verifica el permiso de exportar, registra la auditoría y devuelve los datos vigentes de la solicitud.
// Para actualizar el formato: reemplazar el .xlsx de templates/ y, si cambian las celdas, editar el .mapa.json.
// ============================================================

window.SobretiempoExportXLSX = (function() {
    const RUTA_MAPA = 'templates/INS-DRH-F-30.01_Solicitud_autorizacion.mapa.json?v=1';
    const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    // 'aaaa-mm-dd...' -> 'dd/mm/aaaa'
    const fechaDMA = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v || ''); };
    // Fecha de hoy en hora de Perú, dd/mm/aaaa
    const hoyPeru = () => new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());

    // Llena la plantilla con los datos de la solicitud. Devuelve { filename, mimeType, base64, excedeFilas }.
    async function armar(registro) {
        const p = await window.PlantillaXLSX.abrir(RUTA_MAPA);
        const C = p.mapa.celdas, FILAS = p.mapa.filasFechas, K = p.mapa.columnasFecha;
        const tipo = registro.TIPO_TRABAJO || '';

        p.poner(C.trabajador, (registro.EMPLEADO || '').replace(/\s*\([^)]*\)\s*$/, '').trim());
        p.poner(C.idPersonal, registro.ID_PERSONAL || '');
        p.poner(C.dependencia, registro.DEPENDENCIA || '');
        p.poner(C.marcaSobretiempo, tipo === 'Sobretiempo' ? 'X' : '');
        p.poner(C.marcaFeriado, tipo === 'Feriado' ? 'X' : '');
        p.poner(C.marcaDescanso, tipo === 'Descanso Semanal Obligatorio' ? 'X' : '');

        const fechas = registro.FECHAS || [];
        fechas.slice(0, FILAS.length).forEach((f, i) => {
            const r = FILAS[i];
            p.poner(K.fecha + r, fechaDMA(f.fecha));
            p.poner(K.horaInicio + r, f.horaInicio || '');
            p.poner(K.horaFin + r, f.horaFin || '');
            p.poner(K.horas + r, f.horas ? (f.horas + ' h') : '');
        });

        // Fecha del formato (la elegida en el formulario; si falta, el día de la descarga)
        p.poner(C.fechaFormato, registro.FECHA_FORMATO ? fechaDMA(registro.FECHA_FORMATO) : hoyPeru());
        p.poner(C.actividades, registro.ACTIVIDADES || '');
        p.poner(C.justificacion, registro.JUSTIFICACION || '');

        // Sección II (DRH - SRYBS): autorización registrada en la plataforma.
        // La firma y el sello siguen siendo físicos; aquí solo se deja constancia.
        const logAut = (registro.AUTORIZACION || []).filter(e => e.estado === 'Aprobado').slice(-1)[0];
        if (registro.ESTADO_AUTORIZACION === 'Aprobado' && logAut) {
            p.poner(C.autorizacion, 'Autorizado por la Sección de Remuneraciones y Beneficios Sociales' + (logAut.nota ? '. ' + logAut.nota : '.'));
            p.poner(C.autorizacionFecha, fechaDMA(String(logAut.fecha || '').slice(0, 10)));
        }

        // Sección III (Control de Asistencia): verificación de la ejecución. Solo si ya fue verificada;
        // los descansos compensatorios NO van aquí, son un trámite posterior del banco de horas.
        const v = registro.VERIFICACION;
        if (v) {
            p.poner(C.observaciones, 'Ejecución verificada (' + v.destino + ')' + (v.observaciones ? ': ' + v.observaciones : '.'));
            p.poner(C.totalHorasEfectivas, v.horasEfectivas + ' h');
        }

        const base64 = await p.exportar();
        const limpio = (registro.EMPLEADO || '').replace(/\s*\([^)]*\)\s*$/, '').trim().replace(/[^a-zA-Z0-9À-ÿ]+/g, '_');
        return { filename: `Sobretiempo_${registro.ID_SOLICITUD}_${limpio}.xlsx`, mimeType: MIME, base64, excedeFilas: fechas.length > FILAS.length };
    }

    // Pide al backend los datos vigentes (permiso + auditoría) y arma el archivo.
    // Devuelve { filename, mimeType, base64, excedeFilas, registro } o { error }.
    async function generarPorId(id) {
        try {
            const res = await window.AUTH.request(window.API_URL + '?action=datosFormatoSobretiempo&idSolicitud=' + encodeURIComponent(id));
            if (!res || !res.success || !res.data) return { error: (res && res.message) || 'sin respuesta' };
            const r = await armar(res.data);
            return { ...r, registro: res.data };
        } catch (e) {
            console.error(e);
            return { error: (e && e.message) || 'error al generar el formato' };
        }
    }

    async function generar(registro) {
        if (!registro || !registro.ID_SOLICITUD) {
            window.toast('⚠️ No se encontró la solicitud a exportar', 'warning');
            return false;
        }

        window.toast('⏳ Generando formato desde la plantilla...', 'info');
        const r = await generarPorId(registro.ID_SOLICITUD);
        if (r.error) {
            window.toast('⚠️ ' + r.error, 'warning');
            return false;
        }
        window.descargarArchivoBinario(r.filename, r.base64, r.mimeType);

        const est = r.registro.ESTADO;
        let mensaje;
        if (r.excedeFilas) {
            mensaje = '📥 Formato generado. Ojo: el formato admite 5 fechas; las demás no caben en el documento';
        } else if (est === 'Completo') {
            mensaje = '📥 Formato generado con las Secciones I, II y III completas — falta la firma física en cada una';
        } else if (est === 'Descanso parcial') {
            mensaje = `📥 Formato generado — descanso parcial registrado (quedan ${window.horasHM(r.registro.HORAS_PENDIENTES)} h pendientes). La Sección III refleja lo registrado hasta ahora`;
        } else {
            mensaje = '📥 Formato generado — listo para trámite de firmas (Secciones I y II). La Sección III se completa a medida que se registre el descanso';
        }
        window.toast(mensaje, r.excedeFilas ? 'warning' : 'success');
        return true;
    }

    return { generar, generarPorId };
})();
