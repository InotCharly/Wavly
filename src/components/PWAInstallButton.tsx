import { useState } from "react";
import { Check, Download, MoreVertical, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { ACCENT_THEMES } from "../constants/themes";
import type { UserPreferences } from "../types";

interface PWAInstallButtonProps {
  preferences: UserPreferences;
  showInstalledBadge?: boolean;
}

export function PWAInstallButton({
  preferences,
  showInstalledBadge = false,
}: PWAInstallButtonProps) {
  const { isStandalone, isIOS, isAndroid, canNativeInstall, promptInstall } =
    usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  const accent = ACCENT_THEMES[preferences.accent];

  if (isStandalone) {
    if (!showInstalledBadge) return null;
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${accent.softBgClass} ${accent.textClass} border ${accent.borderClass}`}
      >
        <Check className="w-3.5 h-3.5" />
        <span>App instalada en tu dispositivo</span>
      </span>
    );
  }

  const handleClick = async () => {
    if (canNativeInstall) {
      const accepted = await promptInstall();
      if (accepted) return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="liquid-btn px-3 py-1.5 rounded-full bg-white/[0.11] hover:bg-white/[0.2] border border-white/20 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer shrink-0"
      >
        <Download className={`w-3.5 h-3.5 ${accent.textClass}`} />
        <span className="hidden xs:inline sm:inline">Instalar App</span>
        <span className="sm:hidden xs:hidden">App</span>
      </button>

      {guideOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xl flex items-end sm:items-center justify-center p-4"
          onClick={() => setGuideOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass rounded-3xl max-w-md w-full p-6 space-y-5 text-left"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl ${accent.softBgClass} border ${accent.borderClass} flex items-center justify-center shrink-0`}
                >
                  <Smartphone className={`w-5 h-5 ${accent.textClass}`} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white font-[family-name:var(--font-display)]">
                    Instalar Wavly en tu móvil
                  </h3>
                  <p className="text-xs text-neutral-400">
                    Úsala como app nativa en iPhone, Android o PC y escucha tus descargas sin internet.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Cerrar guía de instalación"
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS || !isAndroid ? (
              <div className="liquid-glass-inner rounded-2xl p-4 space-y-3">
                <div className="text-xs font-semibold text-white">
                  En iPhone o iPad (Safari):
                </div>
                <ol className="space-y-2.5 text-xs text-neutral-300">
                  <li className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-white/10 text-white font-semibold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <span className="flex items-center gap-1.5 flex-wrap">
                      Toca el botón <Share className="w-3.5 h-3.5 text-sky-400 inline" />{" "}
                      <strong className="text-white">Compartir</strong> abajo en Safari.
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-white/10 text-white font-semibold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span className="flex items-center gap-1.5 flex-wrap">
                      Elige <PlusSquare className="w-3.5 h-3.5 text-emerald-400 inline" />{" "}
                      <strong className="text-white">«Añadir a pantalla de inicio»</strong>.
                    </span>
                  </li>
                </ol>
              </div>
            ) : null}

            <div className="liquid-glass-inner rounded-2xl p-4 space-y-3">
              <div className="text-xs font-semibold text-white">
                En Android o PC (Chrome / Edge):
              </div>
              <ol className="space-y-2.5 text-xs text-neutral-300">
                <li className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-white/10 text-white font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span className="flex items-center gap-1.5 flex-wrap">
                    Abre el menú <MoreVertical className="w-3.5 h-3.5 text-neutral-200 inline" />{" "}
                    arriba a la derecha del navegador.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-white/10 text-white font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Pulsa <strong className="text-white">«Instalar aplicación»</strong> o{" "}
                    <strong className="text-white">«Añadir a pantalla de inicio»</strong>.
                  </span>
                </li>
              </ol>
            </div>

            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="w-full py-2.5 rounded-full bg-white hover:bg-neutral-200 text-black text-xs font-semibold cursor-pointer transition-colors"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
}
