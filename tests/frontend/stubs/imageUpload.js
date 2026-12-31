// jsdom no dispone de canvas. El códec real se comprueba en Chromium.
export const compressImage = async file => ({blob:file,thumb:file});
