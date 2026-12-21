const API_URL = window.BARBERSHOP_API_URL
  || (isLocalHost(window.location.hostname)
    ? `http://${window.location.hostname || "localhost"}:4000/api`
    : isProductionHost(window.location.hostname)
      ? "https://api.andreipalych.by/api"
    : `${window.location.origin}/api`);
const BARBERSHOP_TIME_ZONE = "Europe/Minsk";
const FALLBACK_SPECIALIST_PHOTO = "images/home-page/award.jpg";
const CLIENT_CABINET_URL = new URL("/client-cabinet.html", window.location.origin).toString();

// Состояние виджета
let bookingData = {};
let availableDays = [];
let currentMonth = new Date().getMonth();
let currentYear = new Date().getFullYear();

function isLocalHost(hostname) {
  return ["localhost", "127.0.0.1", ""].includes(hostname)
    || /^192\.168\./.test(hostname)
    || /^10\./.test(hostname)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname);
}

function isProductionHost(hostname) {
  return hostname === "andreipalych.by" || hostname === "www.andreipalych.by";
}

function resolveAssetUrl(url, fallback = FALLBACK_SPECIALIST_PHOTO) {
  if (!url) return fallback;
  if (/^(https?:)?\/\//.test(url) || url.startsWith("data:")) return url;
  if (url.startsWith("/uploads/")) return `${API_URL.replace(/\/api$/, "")}${url}`;
  return url;
}

document.addEventListener("DOMContentLoaded", () => {
  // Создаём модальное окно
  const modal = document.createElement("div");
  modal.id = "booking-modal";
  modal.innerHTML = `
    <div class="booking-wrapper">

      <!-- Шапка виджета -->
      <div class="booking-top-bar">
        <button class="booking-back" id="booking-back" style="display:none">&#8592;</button>
        <span class="booking-top-title">Онлайн запись</span>
        <button class="booking-close" id="booking-close">&#10005;</button>
      </div>

      <!-- Шаги -->
      <div id="step-specialist" class="booking-step active"></div>
      <div id="step-calendar"   class="booking-step"></div>
      <div id="step-service"    class="booking-step"></div>
      <div id="step-client"     class="booking-step"></div>
      <div id="step-success"    class="booking-step"></div>
    </div>
  `;
  document.body.appendChild(modal);

  // Кнопка закрытия
  document.getElementById("booking-close").addEventListener("click", closeModal);

  // Закрытие по клику вне виджета
  modal.addEventListener("click", e => {
    if (e.target.id === "booking-modal") closeModal();
  });

  // Кнопка назад
  document.getElementById("booking-back").addEventListener("click", goBack);

  // Все кнопки «Запись» на сайте
  document.querySelectorAll(".ms-button, #open-booking, #floating-booking").forEach(btn => {
    btn.addEventListener("click", e => {
      e.preventDefault();
      openModal();
    });
  });

  if (window.location.hash.startsWith("#booking")) {
    const transfer = getRescheduleContextFromHash();
    setTimeout(() => openModal(transfer), 100);
  }
});

// История шагов для кнопки «Назад»
const stepHistory = [];

function getRescheduleContextFromHash() {
  const separator = window.location.hash.indexOf("?");
  if (separator < 0) return null;
  const params = new URLSearchParams(window.location.hash.slice(separator + 1));
  const token = params.get("transfer");
  const appointmentId = Number(params.get("appointment"));
  const specialistId = Number(params.get("specialist"));
  const serviceId = Number(params.get("service"));
  if (!token || !appointmentId || !specialistId || !serviceId) return null;
  return { token, appointmentId, specialistId, serviceId };
}

function openModal(rescheduleContext = null) {
  bookingData = {};
  availableDays = [];
  bookingVerificationId = null;
  bookingVerificationPayload = null;
  bookingSuccessContext = null;
  bookingRequiresEmailConfirmation = false;
  stepHistory.length = 0;
  document.getElementById("booking-modal").classList.add("active");
  document.querySelector(".booking-top-title").textContent = rescheduleContext ? "Перенос записи" : "Онлайн запись";
  if (rescheduleContext) {
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}#booking`);
    startRescheduleFlow(rescheduleContext);
  } else {
    showStep("specialist");
    loadSpecialists();
  }
}

function closeModal() {
  document.getElementById("booking-modal").classList.remove("active");
  document.querySelector(".booking-top-title").textContent = "Онлайн запись";
  // сбрасываем состояние
  bookingData = {};
  availableDays = [];
  stepHistory.length = 0;
  bookingVerificationId = null;
  bookingVerificationPayload = null;
  bookingSuccessContext = null;
  bookingRequiresEmailConfirmation = false;
  bookingTurnstileToken = null;
}

async function startRescheduleFlow(context) {
  try {
    const [specialistsResponse, servicesResponse] = await Promise.all([
      fetch(`${API_URL}/specialists`),
      fetch(`${API_URL}/specialists/${context.specialistId}/services`),
    ]);
    const specialists = await specialistsResponse.json();
    const services = await servicesResponse.json();
    const specialist = specialists.find(item => Number(item.id) === context.specialistId);
    const service = services.find(item => Number(item.id) === context.serviceId);
    if (!specialistsResponse.ok || !servicesResponse.ok || !specialist || !service) {
      throw new Error("Не удалось загрузить услугу для переноса");
    }

    bookingData = {
      rescheduleToken: context.token,
      rescheduleAppointmentId: context.appointmentId,
      specialistId: specialist.id,
      specialistName: specialist.name,
      specialistPhoto: resolveAssetUrl(specialist.photo),
      specialistDescription: specialist.description || "",
      serviceId: service.id,
      serviceName: service.name,
      serviceDuration: service.duration_min,
      servicePrice: service.price,
    };
    stepHistory.length = 0;
    showStep("calendar");
    await loadCalendar();
  } catch (err) {
    const step = document.getElementById("step-client");
    step.innerHTML = `<div class="form-error">${err.message || "Не удалось открыть перенос"}</div>`;
    stepHistory.length = 0;
    showStep("client");
  }
}

function showStep(name) {
  document.querySelectorAll(".booking-step").forEach(s => s.classList.remove("active"));
  document.getElementById(`step-${name}`).classList.add("active");

  // управляем кнопкой «Назад»
  const backBtn = document.getElementById("booking-back");
  backBtn.style.display = stepHistory.length > 0 ? "block" : "none";
}

function goToStep(name) {
  const current = document.querySelector(".booking-step.active");
  if (current) stepHistory.push(current.id.replace("step-", ""));
  showStep(name);
}

function goBack() {
  if (stepHistory.length === 0) return;
  const prev = stepHistory.pop();
  showStep(prev);
  const backBtn = document.getElementById("booking-back");
  backBtn.style.display = stepHistory.length > 0 ? "block" : "none";
}

// ─────────────────────────────────────────
// ШАГ 1 — СПЕЦИАЛИСТЫ
// ─────────────────────────────────────────
async function loadSpecialists() {
  const res = await fetch(`${API_URL}/specialists`);
  const specialists = await res.json();

  document.getElementById("step-specialist").innerHTML = `
    <div class="booking-section-title">Выберите специалиста</div>
    ${specialists.map(s => `
      <div class="booking-card" onclick="chooseSpecialist(${s.id}, '${s.name}', '${resolveAssetUrl(s.photo, "")}', '${s.description || ""}')">
        <img src="${resolveAssetUrl(s.photo)}" onerror="this.src='${FALLBACK_SPECIALIST_PHOTO}'">
        <div>
          <div class="booking-card-title">${s.name}</div>
          <div class="booking-card-sub">${s.description}</div>
        </div>
      </div>
    `).join("")}
  `;
}

function chooseSpecialist(id, name, photo, description) {
  bookingData.specialistId = id;
  bookingData.specialistName = name;
  bookingData.specialistPhoto = photo;
  bookingData.specialistDescription = description;
  goToStep("service");
  loadServices(id);
}

// ─────────────────────────────────────────
// ШАГ 2 — УСЛУГИ
// ─────────────────────────────────────────
async function loadServices(id) {
  const res = await fetch(`${API_URL}/specialists/${id}/services`);
  const services = await res.json();

  document.getElementById("step-service").innerHTML = `
    <div class="booking-section-title">Выберите услугу</div>
    ${services.map(s => `
      <div class="booking-card" onclick="chooseService(${s.id}, '${s.name}', ${s.duration_min}, ${s.price})">
        <div>
          <div class="booking-card-title">${s.name}</div>
          <div class="booking-card-sub">${formatDuration(s.duration_min)} &mdash; ${s.price} BYN</div>
        </div>
      </div>
    `).join("")}
  `;
}

function chooseService(id, name, duration, price) {
  bookingData.serviceId = id;
  bookingData.serviceName = name;
  bookingData.serviceDuration = duration;
  bookingData.servicePrice = price;
  goToStep("calendar");
  loadCalendar();
}

// ─────────────────────────────────────────
// ШАГ 3 — КАЛЕНДАРЬ
// ─────────────────────────────────────────
async function loadCalendar() {
  // Загружаем доступные дни с бэкенда
  const res = await fetch(
    `${API_URL}/appointments/${bookingData.specialistId}/available?serviceId=${bookingData.serviceId}`
  );
  availableDays = await res.json();

  currentMonth = new Date().getMonth();
  currentYear = new Date().getFullYear();
  renderCalendar();
}

function renderCalendar() {
  const monthNames = [
    "Январь","Февраль","Март","Апрель","Май","Июнь",
    "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"
  ];

  const today = new Date();
  const firstDay = new Date(currentYear, currentMonth, 1);

  // Определяем границы допустимых дней (14 дней вперёд)
  const minDate = new Date(today);
  minDate.setHours(0,0,0,0);
  const maxDate = new Date(today);
  maxDate.setDate(today.getDate() + 14);
  maxDate.setHours(23,59,59,999);

  // День недели первого числа (пн=0 ... вс=6)
  let startWeekday = firstDay.getDay() - 1;
  if (startWeekday < 0) startWeekday = 6;

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();

  // Кнопки навигации по месяцам — только вперёд если нужно
  const nowMonth = today.getMonth();
  const nowYear = today.getFullYear();
  const prevDisabled = (currentYear === nowYear && currentMonth <= nowMonth);
  const nextDisabled = (currentYear === nowYear && currentMonth >= nowMonth + 1);

  let gridHTML = "";

  // Заголовки дней недели
  ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].forEach(d => {
    gridHTML += `<div class="calendar-weekday">${d}</div>`;
  });

  // Пустые ячейки в начале
  for (let i = 0; i < startWeekday; i++) {
    gridHTML += `<div class="calendar-day empty"></div>`;
  }

  // Дни месяца
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(currentYear, currentMonth, d);
    date.setHours(3,0,0,0);
    const dateStr = date.toISOString().slice(0, 10);

    const isToday = (
      d === today.getDate() &&
      currentMonth === today.getMonth() &&
      currentYear === today.getFullYear()
    );

    const inRange = date >= minDate && date <= maxDate;
    const dayData = availableDays.find(x => x.date === dateStr);
    const isAvailable = inRange && dayData && dayData.available;

    let cls = "calendar-day";
    if (isToday) cls += " today";
    if (isAvailable) cls += " available";

    const onclick = isAvailable
      ? `onclick="selectDay('${dateStr}', this)"`
      : "";

    gridHTML += `<div class="${cls}" ${onclick}>${d}</div>`;
  }

  document.getElementById("step-calendar").innerHTML = `
    <div class="booking-calendar">
      ${bookingData.rescheduleToken ? `<div class="booking-section-title">Выберите новое время для услуги «${bookingData.serviceName}»</div>` : ""}
      <div class="calendar-month-nav">
        <button onclick="changeMonth(-1)" ${prevDisabled ? "disabled" : ""}>&#8592;</button>
        <span>${monthNames[currentMonth]} ${currentYear}</span>
        <button onclick="changeMonth(1)" ${nextDisabled ? "disabled" : ""}>&#8594;</button>
      </div>
      <div class="calendar-grid">${gridHTML}</div>
      <div id="slots-container"></div>
    </div>
  `;
}

function changeMonth(dir) {
  currentMonth += dir;
  if (currentMonth > 11) { currentMonth = 0; currentYear++; }
  if (currentMonth < 0)  { currentMonth = 11; currentYear--; }
  renderCalendar();
}

function selectDay(dateStr, el) {
  // Снимаем выделение со всех дней
  document.querySelectorAll(".calendar-day.selected").forEach(d => d.classList.remove("selected"));
  el.classList.add("selected");

  bookingData.selectedDate = dateStr;

  const dayData = availableDays.find(x => x.date === dateStr);
  const container = document.getElementById("slots-container");

  if (!dayData || dayData.slots.length === 0) {
    container.innerHTML = `
      <div class="no-slots">
        <span>📅</span>
        В этот день нет свободного времени
      </div>`;
    return;
  }

  // Делим слоты на «Утро», «День» и «Вечер»
  const morning = dayData.slots.filter(s => new Date(s).getHours() < 12);
  const day = dayData.slots.filter(s => new Date(s).getHours() >= 12 && new Date(s).getHours() < 18);
  const evening = dayData.slots.filter(s => new Date(s).getHours() >= 18);

  let html = "";

  if (morning.length) {
    html += `<div class="slots-header">Утро</div><div class="slots-grid">`;
    morning.forEach(sl => {
      const t = new Date(sl).toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE});
      html += `<div class="time-slot" onclick="chooseSlot('${sl}', this)">${t}</div>`;
    });
    html += `</div>`;
  }

  if (day.length) {
    html += `<div class="slots-header">День</div><div class="slots-grid">`;
    day.forEach(sl => {
      const t = new Date(sl).toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE});
      html += `<div class="time-slot" onclick="chooseSlot('${sl}', this)">${t}</div>`;
    });
    html += `</div>`;
  }

  if (evening.length) {
    html += `<div class="slots-header">Вечер</div><div class="slots-grid">`;
    evening.forEach(sl => {
      const t = new Date(sl).toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE});
      html += `<div class="time-slot" onclick="chooseSlot('${sl}', this)">${t}</div>`;
    });
    html += `</div>`;
  }

  container.innerHTML = html;
}

function chooseSlot(datetime, el) {
  document.querySelectorAll(".time-slot.selected").forEach(s => s.classList.remove("selected"));
  el.classList.add("selected");
  bookingData.datetime_start = datetime;
  // небольшая задержка для визуального фидбека
  setTimeout(() => goToStep("client"), 300);
  if (bookingData.rescheduleToken) showRescheduleForm();
  else showClientForm();
}

function showRescheduleForm() {
  const dt = new Date(bookingData.datetime_start);
  const date = dt.toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: BARBERSHOP_TIME_ZONE,
  });
  const time = dt.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: BARBERSHOP_TIME_ZONE,
  });

  document.getElementById("step-client").innerHTML = `
    <div class="booking-section-title">Подтвердите новое время</div>
    <div class="booking-summary">
      <div class="summary-name">${bookingData.specialistName}</div>
      <div class="summary-sub">${bookingData.serviceName}</div>
      <div class="summary-sub">${date}, ${time}</div>
    </div>
    <div id="reschedule-error" class="form-error" style="display:none"></div>
    <button class="booking-btn" type="button" onclick="submitReschedule()">Перенести запись</button>`;
}

async function submitReschedule() {
  const errorEl = document.getElementById("reschedule-error");
  const submitButton = document.querySelector("#step-client .booking-btn");
  if (!submitButton || submitButton.disabled) return;
  errorEl.style.display = "none";
  submitButton.disabled = true;
  submitButton.textContent = "Переносим...";
  try {
    const response = await fetch(
      `${API_URL}/client/appointments/${bookingData.rescheduleAppointmentId}/reschedule`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Reschedule-Token": bookingData.rescheduleToken,
        },
        body: JSON.stringify({ datetime_start: bookingData.datetime_start }),
      }
    );
    const result = await response.json();
    if (!response.ok || result.error) {
      errorEl.textContent = result.error || "Не удалось перенести запись";
      errorEl.style.display = "block";
      submitButton.disabled = false;
      submitButton.textContent = "Перенести запись";
      return;
    }

    bookingData.rescheduleToken = null;
    document.getElementById("step-success").innerHTML = `
      <div class="booking-success">
        <div class="success-icon">✓</div>
        <h3>Запись перенесена</h3>
        <p>${bookingData.specialistName}</p>
        <p>${bookingData.serviceName}</p>
        <p>${new Date(bookingData.datetime_start).toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: BARBERSHOP_TIME_ZONE })}, ${new Date(bookingData.datetime_start).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: BARBERSHOP_TIME_ZONE })}</p>
        <button class="booking-btn" type="button" onclick="closeModal()">Готово</button>
      </div>`;
    stepHistory.length = 0;
    showStep("success");
  } catch (err) {
    errorEl.textContent = "Ошибка сети. Старая запись сохранена; попробуйте ещё раз.";
    errorEl.style.display = "block";
    submitButton.disabled = false;
    submitButton.textContent = "Перенести запись";
  }
}

// ─────────────────────────────────────────
// ШАГ 4 — ДАННЫЕ КЛИЕНТА
// ─────────────────────────────────────────
// Глобальная переменная для отслеживания состояния формы
let clientFormMode = "check-phone"; // "check-phone" | "new-client" | "existing-client"
let existingClient = null;
let clientPhone = null;
let bookingTurnstileToken = null;
let bookingTurnstileWidgetId = null;
let bookingTurnstileLoadPromise = null;
let bookingVerificationId = null;
let bookingVerificationPayload = null;
let bookingSuccessContext = null;
let bookingRequiresEmailConfirmation = false;

// Шаг 4 — Данные клиента (переработанный)
function showClientForm() {
  clientFormMode = "check-phone";
  existingClient = null;
  renderClientForm();
}

function renderClientForm() {
  if (bookingTurnstileWidgetId !== null && window.turnstile) {
    window.turnstile.remove(bookingTurnstileWidgetId);
  }
  bookingTurnstileWidgetId = null;
  bookingTurnstileToken = null;

  const dt = new Date(bookingData.datetime_start);
  const dateStr = dt.toLocaleDateString("ru-RU", {weekday:"long", day:"numeric", month:"long", timeZone: BARBERSHOP_TIME_ZONE});
  const timeStr = dt.toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE});

  let formHTML = `
    <div class="booking-section-title">Детали записи</div>

    <div class="booking-summary">
      <div class="summary-row">
        <img src="${bookingData.specialistPhoto || "images/home-page/mustache.png"}"
             onerror="this.src='${FALLBACK_SPECIALIST_PHOTO}'"
             class="summary-avatar">
        <div>
          <div class="summary-name">${bookingData.specialistName}</div>
          <div class="summary-sub">Барбер</div>
        </div>
      </div>
      <div class="summary-row">
        <div class="summary-icon">📅</div>
        <div>
          <div class="summary-name">${dateStr}</div>
          <div class="summary-sub">${timeStr} — ${getEndTime(dt, bookingData.serviceDuration)}</div>
        </div>
      </div>
      <div class="summary-divider"></div>
      <div class="summary-service-row">
        <span>${bookingData.serviceName}</span>
        <span>${formatDuration(bookingData.serviceDuration)} · ${bookingData.servicePrice} BYN</span>
      </div>
      <div class="summary-total-row">
        <span>Итого</span>
        <span>${bookingData.servicePrice} BYN</span>
      </div>
    </div>

    <div class="booking-section-title" style="margin-top:20px">Ваши данные</div>
    <div style="padding:0 20px 20px">`;

  if (clientFormMode === "check-phone") {
    // Шаг 1: Проверка номера телефона
    formHTML += `
      <div class="phone-input-wrap">
        <span class="phone-prefix">+375</span>
        <input id="client-phone" class="booking-input phone-field" placeholder="Номер телефона *" maxlength="9" required>
      </div>
      
      <div class="info-note">
        👋 Введите ваш номер телефона. Мы проверим, есть ли у вас уже личный кабинет.
      </div>
      
      <div id="form-error" class="form-error" style="display:none"></div>
      <div class="booking-btn" onclick="checkClientPhone()">Продолжить</div>`;

  } else if (clientFormMode === "existing-client") {
    // Шаг 2a: Существующий клиент - только пароль
    formHTML += `
      <div class="client-info-card">
        <div class="client-welcome">
          <span class="welcome-icon">👋</span>
          <div>
            <div class="welcome-title">Добро пожаловать, ${existingClient.name}!</div>
            <div class="welcome-phone">+375${clientPhone}</div>
          </div>
        </div>
      </div>

      ${existingClient?.hasEmail ? "" : `<input id="client-email" class="booking-input" type="email" autocomplete="email" placeholder="Ваш email *" required>`}
      
      <div class="form-actions">
        <button class="booking-btn secondary" onclick="goBackToPhoneCheck()">Назад</button>
        <button class="booking-btn" onclick="submitBookingExisting()">Записаться</button>
      </div>
      
      <div id="form-error" class="form-error" style="display:none"></div>`;

  } else if (clientFormMode === "new-client") {
    // Шаг 2b: Новый клиент - полная регистрация
    formHTML += `
      <div class="client-info-card">
        <div class="new-client-info">
          <span class="info-icon">✨</span>
          <div>
            <div class="info-title">Создание личного кабинета</div>
            <div class="info-subtitle">Номер +375${clientPhone} не найден</div>
          </div>
        </div>
      </div>
      
      <input id="client-name" class="booking-input" placeholder="Ваше имя *" required>
      <input id="client-email" class="booking-input" type="email" autocomplete="email" placeholder="Ваш email *" required>
      <input id="client-password" class="booking-input" type="password" placeholder="Придумайте пароль (мин. 4 символа) *" required>
      
      <label class="gdpr-checkbox">
        <input type="checkbox" id="gdpr-consent" required>
        <span class="checkmark"></span>
        <span class="gdpr-text">
          Согласен на <a href="/privacy-policy.html" target="_blank">обработку персональных данных</a> 
          и получение SMS-уведомлений
        </span>
      </label>

      <div class="info-note">
        💡 Пароль нужен для входа в личный кабинет, где вы сможете просматривать и отменять записи
      </div>

      <div class="form-actions">
        <button class="booking-btn secondary" onclick="goBackToPhoneCheck()">Назад</button>
        <button class="booking-btn" onclick="submitBookingNew()">Создать кабинет и записаться</button>
      </div>
      
      <div id="form-error" class="form-error" style="display:none"></div>`;
  } else if (clientFormMode === "verification-code") {
    formHTML += `
      <div class="info-note">Код отправлен на номер +375${clientPhone}. Он действует 5 минут.</div>
      <label class="booking-field-label" for="booking-verification-code">Код из SMS</label>
      <input id="booking-verification-code" class="booking-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 цифр">
      ${bookingRequiresEmailConfirmation ? `<div class="info-note">Также подтвердите email: ${bookingVerificationPayload?.client_email || ""}</div>
      <label class="booking-field-label" for="booking-email-verification-code">Код из письма</label>
      <input id="booking-email-verification-code" class="booking-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 цифр">` : ""}
      <div id="form-error" class="form-error" style="display:none"></div>
      <button class="booking-btn" type="button" onclick="confirmBookingCode()">Подтвердить и записаться</button>
      <div class="booking-turnstile-wrap">
        <div class="booking-turnstile-caption">Для повторной отправки пройдите проверку</div>
        <div id="booking-turnstile"></div>
        <button class="booking-btn secondary" type="button" onclick="resendBookingCode()">Отправить код повторно</button>
      </div>`;
  }

  if (clientFormMode === "new-client" || clientFormMode === "existing-client") {
    formHTML += `
      <div class="booking-turnstile-wrap">
        <div class="booking-turnstile-caption">Подтвердите проверку безопасности для отправки SMS-кода</div>
        <div id="booking-turnstile"></div>
      </div>`;
  }

  formHTML += `</div>`;
  document.getElementById("step-client").innerHTML = formHTML;
  if (document.getElementById("booking-turnstile")) renderBookingTurnstile();
}

function loadBookingTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (bookingTurnstileLoadPromise) return bookingTurnstileLoadPromise;

  bookingTurnstileLoadPromise = new Promise((resolve, reject) => {
    let script = document.querySelector("script[data-booking-turnstile]");
    const shouldAppend = !script;
    if (!script) {
      script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.dataset.bookingTurnstile = "true";
    }
    script.addEventListener("load", resolve, { once: true });
    script.addEventListener("error", reject, { once: true });
    if (shouldAppend) document.head.appendChild(script);
  }).catch(error => {
    document.querySelector("script[data-booking-turnstile]")?.remove();
    bookingTurnstileLoadPromise = null;
    throw error;
  });
  return bookingTurnstileLoadPromise;
}

async function renderBookingTurnstile() {
  const container = document.getElementById("booking-turnstile");
  const siteKey = window.BOOKING_TURNSTILE_SITE_KEY;
  if (!container) return;
  if (!siteKey || siteKey.startsWith("REPLACE_")) {
    container.innerHTML = '<div class="form-error">Проверка безопасности не настроена. Запись временно недоступна.</div>';
    return;
  }

  try {
    await loadBookingTurnstile();
    if (!document.getElementById("booking-turnstile")) return;
    bookingTurnstileWidgetId = window.turnstile.render("#booking-turnstile", {
      sitekey: siteKey,
      theme: "auto",
      callback: token => { bookingTurnstileToken = token; },
      "expired-callback": () => { bookingTurnstileToken = null; },
      "error-callback": () => { bookingTurnstileToken = null; },
    });
  } catch (error) {
    container.innerHTML = '<div class="form-error">Не удалось загрузить проверку безопасности. Обновите страницу.</div>';
  }
}

// Проверка номера телефона
async function checkClientPhone() {
  const phone = document.getElementById("client-phone").value.trim();
  const errEl = document.getElementById("form-error");

  if (phone.length < 7) {
    errEl.textContent = "Введите корректный номер телефона.";
    errEl.style.display = "block";
    return;
  }

  errEl.style.display = "none";

  try {
    const res = await fetch(`${API_URL}/client/check-phone`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ phone: "+375" + phone }),
    });

    const data = await res.json();
    
    if (data.error) {
      errEl.textContent = data.error;
      errEl.style.display = "block";
      return;
    }

    if (data.exists) {
      // Клиент существует
      clientFormMode = "existing-client";
      existingClient = data.client;
    } else {
      // Новый клиент
      clientFormMode = "new-client";
      existingClient = null;
    }
    clientPhone = phone;

    renderClientForm();
  } catch (err) {
    errEl.textContent = "Ошибка сети. Попробуйте еще раз.";
    errEl.style.display = "block";
  }
}

// Возврат к проверке телефона
function goBackToPhoneCheck() {
  clientFormMode = "check-phone";
  existingClient = null;
  renderClientForm();
}

// Запись для существующего клиента
async function submitBookingExisting() {
  const phone = "+375" + clientPhone;
  const errEl = document.getElementById("form-error");
  const email = existingClient?.hasEmail ? "" : document.getElementById("client-email")?.value.trim();

  if (!existingClient?.hasEmail && !isValidEmail(email)) {
    errEl.textContent = "Укажите корректный email.";
    errEl.style.display = "block";
    return;
  }

  return beginBookingVerification({
    specialistId: bookingData.specialistId,
    serviceId: bookingData.serviceId,
    client_name: existingClient.name,
    client_phone: phone,
    client_email: email,
    datetime_start: bookingData.datetime_start,
    gdpr_consent: true,
  }, { name: existingClient.name, password: "", isNew: false });
}

// Запись для нового клиента
async function submitBookingNew() {
  const phone = "+375" + clientPhone;
  const name = document.getElementById("client-name").value.trim();
  const email = document.getElementById("client-email").value.trim();
  const password = document.getElementById("client-password").value.trim();
  const gdprConsent = document.getElementById("gdpr-consent").checked;
  const errEl = document.getElementById("form-error");

  if (!name) {
    errEl.textContent = "Введите ваше имя.";
    errEl.style.display = "block";
    return;
  }
  if (!isValidEmail(email)) {
    errEl.textContent = "Укажите корректный email.";
    errEl.style.display = "block";
    return;
  }
  if (!password || password.length < 4) {
    errEl.textContent = "Пароль должен содержать минимум 4 символа.";
    errEl.style.display = "block";
    return;
  }
  if (!gdprConsent) {
    errEl.textContent = "Необходимо согласие на обработку персональных данных.";
    errEl.style.display = "block";
    return;
  }

  return beginBookingVerification({
    specialistId: bookingData.specialistId,
    serviceId: bookingData.serviceId,
    client_name: name,
    client_phone: phone,
    client_email: email,
    client_password: password,
    datetime_start: bookingData.datetime_start,
    gdpr_consent: true,
  }, { name, password, isNew: true });
}

async function beginBookingVerification(payload, successContext) {
  const errEl = document.getElementById("form-error");
  if (!bookingTurnstileToken) {
    errEl.textContent = "Пройдите проверку безопасности перед отправкой SMS-кода.";
    errEl.style.display = "block";
    return;
  }

  const button = clientFormMode === "verification-code"
    ? document.querySelector("#step-client .booking-turnstile-wrap .booking-btn")
    : document.querySelector("#step-client .form-actions .booking-btn:not(.secondary)");
  if (button) {
    button.disabled = true;
    button.textContent = "Отправляем код...";
  }

  try {
    const response = await fetch(`${API_URL}/appointments/verification/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ booking: payload, turnstile_token: bookingTurnstileToken }),
    });
    const result = await response.json();
    bookingTurnstileToken = null;
    if (!response.ok || !result.verification_id) {
      errEl.textContent = result.error || "Не удалось отправить SMS-код";
      errEl.style.display = "block";
      if (button) {
        button.disabled = false;
        button.textContent = clientFormMode === "verification-code"
          ? "Отправить код повторно"
          : successContext.isNew ? "Создать кабинет и записаться" : "Записаться";
      }
      if (window.turnstile && bookingTurnstileWidgetId !== null) window.turnstile.reset(bookingTurnstileWidgetId);
      return;
    }

    bookingVerificationId = result.verification_id;
    bookingVerificationPayload = payload;
    bookingSuccessContext = successContext;
    bookingRequiresEmailConfirmation = Boolean(result.requires_email_confirmation);
    clientFormMode = "verification-code";
    renderClientForm();
  } catch (error) {
    errEl.textContent = "Ошибка сети. Не удалось запросить код подтверждения.";
    errEl.style.display = "block";
    if (button) {
      button.disabled = false;
      button.textContent = clientFormMode === "verification-code"
        ? "Отправить код повторно"
        : successContext.isNew ? "Создать кабинет и записаться" : "Записаться";
    }
    if (window.turnstile && bookingTurnstileWidgetId !== null) window.turnstile.reset(bookingTurnstileWidgetId);
  }
}

async function confirmBookingCode() {
  const code = document.getElementById("booking-verification-code")?.value.trim() || "";
  const emailCode = document.getElementById("booking-email-verification-code")?.value.trim() || "";
  const errEl = document.getElementById("form-error");
  if (!/^\d{6}$/.test(code)) {
    errEl.textContent = "Введите шестизначный код из SMS.";
    errEl.style.display = "block";
    return;
  }
  if (bookingRequiresEmailConfirmation && !/^\d{6}$/.test(emailCode)) {
    errEl.textContent = "Введите шестизначный код из письма.";
    errEl.style.display = "block";
    return;
  }

  const button = document.querySelector("#step-client .booking-btn:not(.secondary)");
  if (!button) return;
  button.disabled = true;
  button.textContent = "Проверяем код...";
  try {
    const verifyResponse = await fetch(`${API_URL}/appointments/verification/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verification_id: bookingVerificationId, code, email_code: emailCode }),
    });
    const verification = await verifyResponse.json();
    if (!verifyResponse.ok || !verification.verified) throw new Error(verification.error || "Не удалось проверить код");

    button.textContent = "Создаём запись...";
    const appointmentResponse = await fetch(`${API_URL}/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verification_id: bookingVerificationId }),
    });
    const result = await appointmentResponse.json();
    if (!appointmentResponse.ok || result.error) throw new Error(result.error || "Не удалось создать запись");

    const context = bookingSuccessContext;
    clientFormMode = context.isNew ? "new-client" : "existing-client";
    bookingVerificationId = null;
    goToStep("success");
    showSuccessStep(context.name, clientPhone, context.password, !context.isNew);
  } catch (error) {
    errEl.textContent = error.message || "Не удалось подтвердить номер";
    errEl.style.display = "block";
    button.disabled = false;
    button.textContent = "Подтвердить и записаться";
  }
}

async function resendBookingCode() {
  if (!bookingVerificationPayload || !bookingSuccessContext) return;
  await beginBookingVerification(bookingVerificationPayload, bookingSuccessContext);
}

// Показ экрана успеха
function showSuccessStep(name, phone, password, isExisting) {
  const dt = new Date(bookingData.datetime_start);
  const passwordRow = isExisting ? "" : `<div>Пароль: <strong>${password}</strong></div>`;
  
  document.getElementById("step-success").innerHTML = `
    <div class="booking-success">
      <div class="success-icon">✓</div>
      <h3>Вы успешно записаны!</h3>
      <p><strong>${bookingData.specialistName}</strong></p>
      <p>${bookingData.serviceName} · ${formatDuration(bookingData.serviceDuration)}</p>
      <p>${dt.toLocaleDateString("ru-RU", {weekday:"long", day:"numeric", month:"long", timeZone: BARBERSHOP_TIME_ZONE})},
         ${dt.toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE})}</p>
      
      <div class="cabinet-info">
        <h4>📱 Личный кабинет</h4>
        <p>${isExisting ? 'Войдите в личный кабинет для управления записями:' : 'Ваш личный кабинет создан! Данные для входа:'}</p>
        <div class="cabinet-credentials">
          <div>Телефон: <strong>+375${phone}</strong></div>
          ${passwordRow}
        </div>
        <button class="booking-btn" onclick="openClientCabinet()" style="margin-top:15px">
          Войти в личный кабинет
        </button>
      </div>
      
      <div class="booking-btn" style="margin-top:20px" onclick="closeModal()">Закрыть</div>
    </div>
  `;
}

function openClientCabinet() {
  const phone = clientPhone || document.getElementById("client-phone")?.value;
  const password = bookingSuccessContext?.password || document.getElementById("client-password")?.value;
  
  if (phone && password && bookingSuccessContext?.isNew) {
    // Для новых клиентов сразу авторизуемся в кабинете
    const normalizedPhone = "+375" + phone.trim();
    
    fetch(`${API_URL}/client/auth`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        phone: normalizedPhone,
        password,
        mode: 'login'
      }),
    })
    .then(res => res.json())
    .then(data => {
      if (data.token) {
        localStorage.setItem('client_token', data.token);
      }
      window.open(CLIENT_CABINET_URL, '_blank');
    })
    .catch(() => {
      window.open(CLIENT_CABINET_URL, '_blank');
    });
  } else {
    window.open(CLIENT_CABINET_URL, '_blank');
  }
}

function getEndTime(start, duration) {
  const end = new Date(start.getTime() + duration * 60000);
  return end.toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", timeZone: BARBERSHOP_TIME_ZONE});
}


function formatDuration(value) {
  const totalMinutes = Number(value);
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return "";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} мин`;
  if (!minutes) return `${hours} ч`;
  return `${hours} ч ${minutes} мин`;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim())
    && String(value).trim().length <= 254;
}

// Плавающая кнопка
// document.addEventListener("DOMContentLoaded", () => {
//   const floatingBtn = document.getElementById("floating-booking");
//   if (floatingBtn) {
//     floatingBtn.addEventListener("click", openModal);
//   }
// });
