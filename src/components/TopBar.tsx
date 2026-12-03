import React, { useState } from 'react';
import { Sliders, Brain, Camera, BookHeart, CalendarDays, Archive, Server, RotateCcw, Terminal, LogOut, EyeOff, LayoutGrid, X, ChevronRight } from 'lucide-react';
import { GirlfriendPersona, RealWorldContext } from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  girlfriend: GirlfriendPersona;
  context: RealWorldContext;
  onOpenCustomizer: () => void;
  onOpenGallery: () => void;
  onOpenMemory: () => void;
  onOpenHiddenThoughts?: () => void;
  hiddenThoughtsCount?: number;
  onOpenDiary: () => void;
  onOpenCalendar?: () => void;
  calendarBadgeLabel?: string | null;
  onOpenArchives?: () => void;
  archiveCount?: number;
  onOpenSettings: () => void;
  onOpenLogs?: () => void;
  onOpenReset?: () => void;
  onOpenPortrait?: () => void;
  onLogout?: () => void;
  username?: string | null;
  activeTokens: number;
  isSpicyMode?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  girlfriend,
  context,
  onOpenCustomizer,
  onOpenGallery,
  onOpenMemory,
  onOpenHiddenThoughts,
  hiddenThoughtsCount = 0,
  onOpenDiary,
  onOpenCalendar,
  calendarBadgeLabel,
  onOpenArchives,
  archiveCount = 0,
  onOpenSettings,
  onOpenLogs,
  onOpenReset,
  onOpenPortrait,
  onLogout,
  username,
  activeTokens,
  isSpicyMode = false,
}) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const mobileBadgeTotal = hiddenThoughtsCount + (calendarBadgeLabel ? 1 : 0);

  return (
    <>
    <header className={`sticky top-0 shrink-0 z-30 flex items-center justify-between gap-3 sm:gap-8 px-3 sm:px-6 py-2 sm:py-3 backdrop-blur-md border-b transition-colors duration-500 ${
      isSpicyMode
        ? 'bg-[#180710]/95 border-rose-900/50 shadow-lg shadow-rose-950/30'
        : 'bg-[#0b0d14]/90 border-slate-800/80'
    }`}>
      
      {/* Zone 1: Single text element wordmark + Her clickable avatar */}
      <div className="flex items-center gap-3 shrink-0">
        <a href="/" className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 font-display group">
          <BrandLogo className="w-8 h-8 rounded-xl shadow-md shadow-rose-500/25 group-hover:scale-105 transition-transform" />
          <span>Aura AI</span>
        </a>

        {/* Quiet status chip showing her avatar, name & city */}
        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 pl-2.5 border-l border-slate-800">
          <button
            type="button"
            onClick={onOpenPortrait || onOpenCustomizer}
            className="flex items-center gap-2 hover:opacity-90 transition group cursor-pointer"
            title="Cliquer pour afficher son portrait officiel en grand 📸"
          >
            <div className="w-6 h-6 rounded-full overflow-hidden border border-rose-500/40 group-hover:border-rose-400 group-hover:scale-105 transition shadow-sm bg-black">
              <img
                src={girlfriend.appearance.avatarUrl}
                alt={girlfriend.name}
                className="w-full h-full object-cover"
              />
            </div>
            <span className="text-slate-200 font-medium group-hover:text-rose-300 transition">{girlfriend.name}</span>
          </button>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>{context.city}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-rose-400/90">{context.temperature}°C</span>
        </div>
      </div>

      {/* Zone 2: 4–5 clean single-line text navigation links */}
      <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-400">
        <button 
          onClick={onOpenGallery} 
          className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Camera className="w-3.5 h-3.5 text-rose-400" />
          <span>Album Privé</span>
        </button>

        <button 
          onClick={onOpenMemory} 
          className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Brain className="w-3.5 h-3.5 text-purple-400" />
          <span>Mémoire Légère</span>
          <span className="text-[10px] font-mono font-normal text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
            {activeTokens} tok
          </span>
        </button>

        {onOpenHiddenThoughts && (
          <button
            onClick={onOpenHiddenThoughts}
            className="hover:text-fuchsia-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 tabular-nums cursor-pointer"
            title="Voir ses pensées cachées (floutées par défaut)"
          >
            <EyeOff className="w-3.5 h-3.5 text-fuchsia-400" />
            <span>{hiddenThoughtsCount > 0 ? `Pensées · ${hiddenThoughtsCount}` : 'Pensées'}</span>
          </button>
        )}

        <button 
          onClick={onOpenDiary} 
          className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <BookHeart className="w-3.5 h-3.5 text-pink-400" />
          <span>Journal Intime</span>
        </button>

        {onOpenCalendar && (
          <button
            onClick={onOpenCalendar}
            className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 tabular-nums"
          >
            <CalendarDays className="w-3.5 h-3.5 text-amber-400" />
            <span>{calendarBadgeLabel ? `Calendrier · ${calendarBadgeLabel}` : 'Calendrier'}</span>
          </button>
        )}

        {onOpenArchives && (
          <button
            onClick={onOpenArchives}
            className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 tabular-nums cursor-pointer"
            title="Consulter et restaurer vos anciennes Girlfriends (photos, messages & souvenirs)"
          >
            <Archive className="w-3.5 h-3.5 text-rose-400" />
            <span>{archiveCount > 0 ? `Mes Ex · ${archiveCount}` : 'Mes Ex'}</span>
          </button>
        )}

        <button 
          onClick={onOpenSettings} 
          className="hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Server className="w-3.5 h-3.5 text-slate-400" />
          <span>Moteurs & LLM</span>
        </button>

        {onOpenLogs && (
          <button 
            onClick={onOpenLogs} 
            className="hover:text-purple-300 text-slate-400 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 bg-slate-900/60 hover:bg-slate-800 px-2 py-1 rounded-lg border border-slate-800"
            title="Consulter le journal de logs & débogage en direct"
          >
            <Terminal className="w-3.5 h-3.5 text-purple-400" />
            <span>Logs</span>
          </button>
        )}

        {onOpenReset && (
          <button 
            onClick={onOpenReset} 
            className="hover:text-rose-400 text-slate-500 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1"
            title="Options de réinitialisation (Soft & Hard)"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </nav>

      {/* Zone 3: Primary action + Logout (Desktop) / Settings + Hub Menu (Mobile) */}
      <div className="flex items-center gap-2 shrink-0">
        <PWAInstallButton />

        {/* Mobile compact actions: Moteurs & LLM + Hub Sheet */}
        <div className="flex md:hidden items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Moteurs et paramètres LLM"
            title="Moteurs & LLM"
            className="min-w-[40px] h-10 px-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white flex items-center justify-center transition active:scale-95"
          >
            <Server className="w-4 h-4 text-slate-300" />
          </button>

          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Ouvrir le menu d'outils"
            className="relative min-h-[40px] px-3 py-2 text-xs font-medium text-slate-100 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-xl transition flex items-center gap-1.5 active:scale-95 whitespace-nowrap shrink-0"
          >
            <LayoutGrid className="w-4 h-4 text-rose-400" />
            <span>Menu</span>
            {mobileBadgeTotal > 0 && (
              <span className="ml-0.5 text-[10px] font-mono font-semibold text-fuchsia-300">
                · {mobileBadgeTotal}
              </span>
            )}
          </button>
        </div>
        
        {/* Desktop actions */}
        <button
          onClick={onOpenCustomizer}
          className="hidden md:flex px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 rounded-xl shadow-md shadow-rose-500/20 transition-all active:scale-95 whitespace-nowrap shrink-0 items-center gap-1.5"
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Personnaliser</span>
        </button>

        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="hidden md:flex px-3 py-2 text-xs font-medium text-slate-300 hover:text-white bg-slate-900/80 hover:bg-slate-800 border border-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 items-center gap-1.5"
            title={username ? `Déconnexion (${username})` : 'Déconnexion'}
            aria-label="Déconnexion"
          >
            <LogOut className="w-3.5 h-3.5 text-slate-400" />
            <span>Déconnexion</span>
          </button>
        )}
      </div>

    </header>

    {/* Mobile Hub Bottom Sheet (Pensées, Calendrier, Mes Ex, Paramètres, Logs, Reset, Déconnexion) */}
    {isMobileMenuOpen && (
      <div
        onClick={() => setIsMobileMenuOpen(false)}
        className="md:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-h-[85vh] flex flex-col rounded-t-3xl bg-[#10121c] border-t border-slate-800 shadow-2xl overflow-hidden pb-safe"
        >
          <div className="w-10 h-1.5 bg-slate-700 rounded-full mx-auto my-3 shrink-0" />

          <div className="px-5 pb-3 border-b border-slate-800/80 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Espace &amp; Outils</h3>
              <p className="text-[11px] text-slate-400">
                {girlfriend.name} · {context.city} · {context.temperature}°C
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              aria-label="Fermer le menu"
              className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-800/70 px-3 py-1">
            {onOpenHiddenThoughts && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onOpenHiddenThoughts();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-fuchsia-500/15 border border-fuchsia-500/30 flex items-center justify-center text-fuchsia-300 shrink-0">
                    <EyeOff className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white block">Pensées cachées</span>
                    <span className="text-[11px] text-slate-400 block truncate">
                      {hiddenThoughtsCount > 0
                        ? `${hiddenThoughtsCount} non-dit${hiddenThoughtsCount > 1 ? 's' : ''} actif${hiddenThoughtsCount > 1 ? 's' : ''} · flouté par défaut`
                        : 'Jardin secret flouté par défaut'}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}

            {onOpenCalendar && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onOpenCalendar();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                    <CalendarDays className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white block">Calendrier relationnel</span>
                    <span className="text-[11px] text-slate-400 block truncate">
                      {calendarBadgeLabel ? `Prochain rendez-vous : ${calendarBadgeLabel}` : 'Dates, souvenirs & compte à rebours'}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}

            {onOpenArchives && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onOpenArchives();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0">
                    <Archive className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white block">Mes Ex &amp; Archives</span>
                    <span className="text-[11px] text-slate-400 block truncate">
                      {archiveCount > 0 ? `${archiveCount} profil${archiveCount > 1 ? 's' : ''} sauvegardé${archiveCount > 1 ? 's' : ''}` : 'Photos, échanges & restauration'}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setIsMobileMenuOpen(false);
                onOpenMemory();
              }}
              className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 shrink-0">
                  <Brain className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-white block">Mémoire &amp; Tokens</span>
                  <span className="text-[11px] text-slate-400 block tabular-nums">
                    {activeTokens} tokens actifs par tour
                  </span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setIsMobileMenuOpen(false);
                onOpenSettings();
              }}
              className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 shrink-0">
                  <Server className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-white block">Moteurs &amp; LLM</span>
                  <span className="text-[11px] text-slate-400 block truncate">
                    Modèles texte, selfies, voix &amp; ville
                  </span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>

            {onOpenLogs && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onOpenLogs();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-300 shrink-0">
                    <Terminal className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white block">Logs &amp; Diagnostic</span>
                    <span className="text-[11px] text-slate-400 block">Journal d’activité en direct</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}

            {onOpenReset && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onOpenReset();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-400 shrink-0">
                    <RotateCcw className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-rose-300 block">Reset / Vider</span>
                    <span className="text-[11px] text-slate-400 block">Soft reset ou nouvelle Girlfriend</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}

            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  onLogout();
                }}
                className="w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/70 rounded-xl transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 shrink-0">
                    <LogOut className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-slate-200 block">Déconnexion</span>
                    {username && <span className="text-[11px] text-slate-500 block">Session : {username}</span>}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}
          </div>
        </div>
      </div>
    )}
    </>
  );
};
