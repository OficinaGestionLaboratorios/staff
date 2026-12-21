// ============================================================
// SOBRETIEMPO-MODEL.JS — Datos y cálculos puros del módulo Sobretiempo
// ============================================================
// Mismo criterio que horario-model.js: nada aquí toca el DOM, solo
// estructuras de datos y cálculos, para que sobretiempo-ui.js y
// sobretiempo.js los reutilicen sin duplicar lógica.
//
// El flujo tiene DOS fases (ver INS-DRH-P-30, Sección I y III del
// formato INS-DRH-F-30.01):
//   Fase 1 "Generación de horas" → registra el jefe inmediato cuando
//   se autoriza/ejecuta el sobretiempo, feriado o DSO. Admite hasta
//   MAX_FECHAS fechas dentro de la misma solicitud (igual que el
//   formato oficial permite hasta 5 filas de fecha/hora).
//   Fase 2 "Registro del descanso" → registra Control de Asistencia
//   cada vez que el trabajador toma parte (o todo) de su descanso
//   compensatorio. Se puede registrar VARIAS veces para la misma
//   solicitud (ej. 21h generadas, 12h tomadas hoy, 9h pendientes
//   para otro día) — el ESTADO pasa de "Pendiente de descanso" a
//   "Descanso parcial" y recién a "Completo" cuando la suma de
//   todos los descansos cubre el total generado.
// ============================================================

window.SobretiempoModel = (function() {

    // Igual al límite de filas de fecha/hora que trae el formato
    // oficial (filas 13 a 17 de INS-DRH-F-30.01).
    const MAX_FECHAS = 5;

    const TIPOS = [
        { value: 'Sobretiempo',                     label: 'Trabajo en sobretiempo' },
        { value: 'Feriado',                          label: 'Trabajo en día feriado' },
        { value: 'Descanso Semanal Obligatorio',     label: 'Trabajo en día de descanso semanal obligatorio' }
    ];

    // "Descanso parcial" usa una clase de badge nueva (amber, ver
    // css/styles.css: .badge-estado.estado-parcial) para distinguirse
    // claramente de "Pendiente" (azul) y "Completo" (verde).
    const ESTADO_INFO = {
        'Pendiente de descanso': { clase: 'estado-programado', icono: 'fa-hourglass-half' },
        'Descanso parcial':      { clase: 'estado-parcial',    icono: 'fa-adjust' },
        'Completo':              { clase: 'estado-vigente',    icono: 'fa-check-circle' }
    };

    // v128 — Calendario REFERENCIAL de feriados nacionales (Perú) para las reglas 6.2.2 y 6.2.3 del
    // INS-DRH-P-30. No incluye feriados puntuales ni "días puente" que decrete el Gobierno: RR.HH. debe
    // completarlo cuando corresponda (agregar las fechas ISO a este arreglo).
    const FERIADOS = [
        '2026-01-01', '2026-04-02', '2026-04-03', '2026-05-01', '2026-06-07', '2026-06-29', '2026-07-23', '2026-07-28', '2026-07-29',
        '2026-08-06', '2026-08-30', '2026-10-08', '2026-11-01', '2026-12-08', '2026-12-09', '2026-12-25',
        '2027-01-01', '2027-03-25', '2027-03-26', '2027-05-01', '2027-06-07', '2027-06-29', '2027-07-23', '2027-07-28', '2027-07-29',
        '2027-08-06', '2027-08-30', '2027-10-08', '2027-11-01', '2027-12-08', '2027-12-09', '2027-12-25'
    ];
    const aISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const desdeISO = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
    function esFeriado(iso) { return FERIADOS.indexOf(String(iso).slice(0, 10)) !== -1; }
    function diaSiguienteISO(iso) { const d = desdeISO(iso); d.setDate(d.getDate() + 1); return aISO(d); }
    // n días hábiles después de una fecha (lunes a viernes, sin feriados del calendario referencial).
    function sumarDiasHabiles(iso, n) {
        const d = desdeISO(iso);
        let k = 0;
        while (k < n) { d.setDate(d.getDate() + 1); const wd = d.getDay(); if (wd !== 0 && wd !== 6 && !esFeriado(aISO(d))) k++; }
        return aISO(d);
    }

    // v125 — Flujo alineado a INS-DRH-P-30 / F-30.01: propuesta del técnico (opcional) → jefe completa y
    // firma la Sección I → el trabajador acepta al firmar el formato (v134) → remisión a SRYBS (correo o físico) → SRYBS decide
    // (Sección II) → ejecución con biométrico → Control de Asistencia verifica (Sección III) → banco.
    // Estados de aprobación (flujo real): se imprime el formato → lo firma y sella el
// jefe directo → se deriva en físico a la Dirección de RR.HH. ('Derivado a RR.HH.')
// → RR.HH. evalúa y firma ('Aprobado') o no procede ('Rechazado').
    const AUTORIZACION_INFO = {
        'Pendiente de aprobación': { clase: 'estado-parcial', icono: 'fa-hourglass-half' },
        'Derivado a RR.HH.':       { clase: 'estado-programado', icono: 'fa-paper-plane' },
        'Aprobado':                { clase: 'estado-vigente', icono: 'fa-check-double' },
        'Rechazado':           { clase: 'estado-vencido',     icono: 'fa-ban' },
        'Anulado':             { clase: 'estado-vencido',     icono: 'fa-times-circle' }
    };

    function horaAMinutos(hhmm) {
        if (!hhmm) return null;
        const [h, m] = hhmm.split(':').map(Number);
        if (Number.isNaN(h) || Number.isNaN(m)) return null;
        return h * 60 + m;
    }

    // Igual que HorarioModel.diferenciaMinutos: si la hora fin es <=
    // que la de inicio, se asume que el turno cruza la medianoche.
    function diferenciaMinutos(horaInicio, horaFin) {
        const ini = horaAMinutos(horaInicio);
        const fin = horaAMinutos(horaFin);
        if (ini === null || fin === null) return null;
        let diff = fin - ini;
        if (diff <= 0) diff += 24 * 60;
        return diff;
    }

    // Horas EFECTIVAS = jornada total (inicio→fin) menos el refrigerio
    // (inicio→salida de refrigerio), si se registró. El refrigerio es
    // opcional: si no se indican ambas horas, no se descuenta nada.
    // Se usa para las horas de CADA fecha (Fase 1) y para las horas
    // de CADA descanso registrado (Fase 2) — mismo cálculo, distinto
    // par de horas.
    function calcularTotalHoras(horaInicio, horaFin, refrigerioInicio, refrigerioFin) {
        const diff = diferenciaMinutos(horaInicio, horaFin);
        if (diff === null) return '0.00';
        const refrigerio = diferenciaMinutos(refrigerioInicio, refrigerioFin) || 0;
        const efectivo = Math.max(diff - refrigerio, 0);
        return (efectivo / 60).toFixed(2);
    }

    // Duración del refrigerio en horas, para mostrarla aparte en el
    // formulario (ej. "0.50 h de refrigerio descontadas").
    function calcularDuracionRefrigerio(refrigerioInicio, refrigerioFin) {
        const diff = diferenciaMinutos(refrigerioInicio, refrigerioFin);
        return diff === null ? '0.00' : (diff / 60).toFixed(2);
    }

    function fechaATextoLegible(fechaISO) {
        if (!fechaISO) return '';
        const soloFecha = String(fechaISO).slice(0, 10);
        const [y, m, d] = soloFecha.split('-');
        if (!y || !m || !d) return fechaISO;
        return `${d}/${m}/${y}`;
    }

    // Suma las horas efectivas de un arreglo de fechas ya calculadas
    // (cada una con su campo "horas", string tipo "2.00"). Se usa
    // tanto para el total generado (Fase 1) como, en la UI, para
    // mostrar el acumulado de descansos ya registrados.
    function sumarHorasFechas(fechas) {
        const total = (fechas || []).reduce((acc, f) => acc + (parseFloat(f.horas) || 0), 0);
        return total.toFixed(2);
    }

    // Arma el payload de Fase 1 (creación o edición de la solicitud).
    function construirPayloadFase1({ personal, dependencia, tipoTrabajo, fechas, actividades, justificacion, fechaFormato, idSolicitud }) {
        const fechasCalculadas = (fechas || []).map(f => ({
            fecha: f.fecha,
            horaInicio: f.horaInicio,
            horaFin: f.horaFin,
            refrigerioInicio: f.refrigerioInicio || '',
            refrigerioFin: f.refrigerioFin || '',
            horas: calcularTotalHoras(f.horaInicio, f.horaFin, f.refrigerioInicio, f.refrigerioFin)
        }));

        const payload = {
            CODE: personal.CODE,
            ID_PERSONAL: personal.ID_PERSONAL,
            EMPLEADO: window.formatearPersonalSeleccionado(personal),
            DEPENDENCIA: (dependencia || '').trim(),
            TIPO_TRABAJO: tipoTrabajo,
            FECHAS_JSON: JSON.stringify(fechasCalculadas),
            TOTAL_HORAS: sumarHorasFechas(fechasCalculadas),
            ACTIVIDADES: (actividades || '').trim(),
            JUSTIFICACION: (justificacion || '').trim(),
            FECHA_FORMATO: (fechaFormato || '').trim()
        };
        if (idSolicitud) payload.ID_SOLICITUD = idSolicitud;
        return payload;
    }

    // Arma el payload de UN NUEVO descanso a agregar (Fase 2). Se
    // puede llamar varias veces para la misma solicitud: cada
    // llamada agrega un registro más al backend, no reemplaza al
    // anterior.
    function construirPayloadFase2({ idSolicitud, fechaDescanso, horaInicioDescanso, horaFinDescanso, refrigerioDescansoInicio, refrigerioDescansoFin, observaciones }) {
        return {
            ID_SOLICITUD: idSolicitud,
            FECHA_DESCANSO: fechaDescanso,
            HORA_INICIO_DESCANSO: horaInicioDescanso || '',
            HORA_FIN_DESCANSO: horaFinDescanso || '',
            REFRIGERIO_DESCANSO_INICIO: refrigerioDescansoInicio || '',
            REFRIGERIO_DESCANSO_FIN: refrigerioDescansoFin || '',
            TOTAL_HORAS_EFECTIVAS: calcularTotalHoras(horaInicioDescanso, horaFinDescanso, refrigerioDescansoInicio, refrigerioDescansoFin),
            OBSERVACIONES_DESCANSO: (observaciones || '').trim()
        };
    }

    // Quita campos vacíos del detalle de cada fecha de descanso para que
    // el JSON (que viaja en la URL) sea lo más corto posible.
    function compactarFechasDescanso(fechasDescanso) {
        return (fechasDescanso || []).map(f => {
            if (!f || typeof f !== 'object') return f;
            const o = {};
            Object.keys(f).forEach(k => { if (f[k] !== '' && f[k] !== null && f[k] !== undefined) o[k] = f[k]; });
            return o;
        });
    }

    function construirPayloadBanco({ personal, selecciones, fechasDescanso, equivalencia, observaciones, destinatario }) {
        return {
            CODE: personal.CODE,
            ID_PERSONAL: personal.ID_PERSONAL || '',
            EMPLEADO: window.formatearPersonalSeleccionado(personal),
            SELECCIONES_JSON: JSON.stringify(selecciones || []),
            FECHAS_DESCANSO_JSON: JSON.stringify(compactarFechasDescanso(fechasDescanso)),
            DESTINATARIO: (destinatario || '').trim(),
            EQUIVALENCIA: equivalencia || '',
            OBSERVACIONES: (observaciones || '').trim()
        };
    }

    function calcularEquivalenciaBanco(totalHoras, jornadaDiaria) {
        const total=parseFloat(totalHoras)||0, jornada=parseFloat(jornadaDiaria)||0;
        if (!jornada || jornada<=0) return `${horasDecimalATextoHM(total)} h`;
        const dias=Math.floor((total+0.0001)/jornada);
        const resto=+(total-dias*jornada).toFixed(2);
        if (dias && resto) return `${dias} día${dias===1?'':'s'} + ${horasDecimalATextoHM(resto)} h`;
        if (dias) return `${dias} día${dias===1?'':'s'}`;
        return `${horasDecimalATextoHM(total)} h`;
    }

    // ---- Helpers para el correo de descanso compensatorio (Fase 2) ----
    const DIAS_SEMANA_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

    // "domingo, 28/06/2026" — mismo formato que usa el modelo de
    // correo real (día de la semana en minúscula + fecha dd/mm/yyyy).
    function diaSemanaYFechaTexto(fechaISO) {
        if (!fechaISO) return '';
        const soloFecha = String(fechaISO).slice(0, 10);
        const [y, m, d] = soloFecha.split('-').map(Number);
        if (!y || !m || !d) return fechaATextoLegible(fechaISO);
        const fecha = new Date(y, m - 1, d);
        const dia = DIAS_SEMANA_ES[fecha.getDay()] || '';
        return `${dia}, ${fechaATextoLegible(fechaISO)}`;
    }

    // 8.8 -> "8:48" (mismo formato "TOTAL" que usa el modelo de correo
    // real, horas:minutos en vez de horas decimales).
    function horasDecimalATextoHM(horasDecimal) {
        const horas = parseFloat(horasDecimal) || 0;
        const totalMin = Math.round(horas * 60);
        const hh = Math.floor(Math.abs(totalMin) / 60);
        const mm = Math.abs(totalMin) % 60;
        return `${totalMin < 0 ? '-' : ''}${hh}:${String(mm).padStart(2, '0')}`;
    }

    // v153: estado de aprobación efectivo. Ya no hay aprobación manual: 'Pendiente de aprobación' y
    // 'Derivado a RR.HH.' (registros anteriores) cuentan como 'Aprobado'; solo se distinguen Rechazado y Anulado.
    function estadoAut(r) {
        const e = (r && r.ESTADO_AUTORIZACION) || 'Aprobado';
        return (e === 'Rechazado' || e === 'Anulado') ? e : 'Aprobado';
    }
    // Una solicitud está en el banco cuando está aprobada y su ejecución fue verificada
    // (o, por compatibilidad, ya tiene horas comprometidas/utilizadas en el banco).
    function enBanco(r) {
        return estadoAut(r) === 'Aprobado' && (!!r.VERIFICACION && r.VERIFICACION.destino !== 'Pago' || parseFloat(r.HORAS_BANCO || 0) > 0);
    }
    return {
        estadoAut, enBanco,
        MAX_FECHAS, TIPOS, ESTADO_INFO, AUTORIZACION_INFO, FERIADOS, esFeriado, diaSiguienteISO, sumarDiasHabiles,
        horaAMinutos, calcularTotalHoras, calcularDuracionRefrigerio, fechaATextoLegible, sumarHorasFechas,
        construirPayloadFase1, construirPayloadFase2, construirPayloadBanco, calcularEquivalenciaBanco,
        diaSemanaYFechaTexto, horasDecimalATextoHM
    };
})();
