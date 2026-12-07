// Пример настроек с подключённым Firebase. Значения берутся в консоли Firebase: Настройки проекта, Ваши приложения, Веб-приложение.
window.KC_CONFIG = {
  teamOwnerEmail: "", // Должен совпадать с владельцем в firestore.rules.
  allowProd: false,
  sw: true,
  // Публичный Client ID веб-клиента Google OAuth для загрузки счетов на Google Диск.
  invoiceDriveClientId: "",
  firebase: {
    apiKey: "ВСТАВЬТЕ",
    authDomain: "ВАШ-ПРОЕКТ.firebaseapp.com",
    projectId: "ВАШ-ПРОЕКТ",
    appId: "ВСТАВЬТЕ"
  }
};
