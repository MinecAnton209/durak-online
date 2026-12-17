<script setup>
import { onMounted, ref, reactive, computed, watch, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useGameStore } from '@/stores/game';
import { useSocketStore } from '@/stores/socket';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import { useFriendsStore } from '@/stores/friends';
import { useI18n } from 'vue-i18n';

import Card from '@/components/game/Card.vue';
import ShufflingLoader from '@/components/ui/ShufflingLoader.vue';
import DealingAnimation from '@/components/game/DealingAnimation.vue';
import GameOverModal from '@/components/game/GameOverModal.vue';
import GameChat from '@/components/game/GameChat.vue';
import MusicPlayer from '@/components/game/MusicPlayer.vue';
import FriendsModal from '@/components/ui/FriendsModal.vue';

const route = useRoute();
const router = useRouter();
const gameStore = useGameStore();
const socketStore = useSocketStore();
const authStore = useAuthStore();
const toast = useToastStore();
const friendsStore = useFriendsStore();
const { t } = useI18n();

const urlGameId = route.params.id.toUpperCase();

const errorMessage = ref('');
const isLoading = ref(true);
const gameInfo = ref(null);

const isFriendsOpen = ref(false);
const friendsModalTab = ref('friends');

const localMaxPlayers = ref(2);
const localDeckSize = ref(36);
const localTurnDuration = ref(60);

const isPlayerInGame = computed(() => gameStore.gameId === urlGameId && !!gameStore.playerId);
const isGameStarted = computed(() => gameStore.gameStatus === 'playing');
const currentUrl = computed(() => window.location.href);

const sheetOpen = ref(false);
const handleLobbyKeydown = (e) => { if (e.key === 'Escape') sheetOpen.value = false; };
const maxPlayers = computed(() => gameStore.settings?.maxPlayers || 2);
const emptySeats = computed(() => Math.max(0, maxPlayers.value - gameStore.players.length));

const timerProgress = ref(100);
let timerInterval = null;

const isTimerMine = computed(() => {
  return gameStore.isMyTurn || gameStore.canPass || gameStore.canTake;
});

const opponents = computed(() => {
  if (!gameStore.players.length) return [];
  if (!gameStore.playerId) return gameStore.players;
  const myIndex = gameStore.players.findIndex(p => p.id === gameStore.playerId);
  if (myIndex === -1) return gameStore.players;
  return [...gameStore.players.slice(myIndex + 1), ...gameStore.players.slice(0, myIndex)];
});

const opponentsGridClass = computed(() => {
  const count = opponents.value.length;
  if (count === 1) return 'justify-center';
  return 'justify-between';
});

const getOpponentCardStyle = (index, total) => {
  if (total <= 1) return { zIndex: index };
  const center = (total - 1) / 2;
  const spread = 8; const height = 1.5; const offsetY = 12;
  const rotate = (index - center) * spread;
  const translateY = Math.abs(index - center) * height + offsetY;
  const translateX = (index - center) * 2;
  return {
    transform: `translateX(${translateX}px) translateY(${translateY}px) rotate(${rotate}deg)`,
    zIndex: index,
    transitionDelay: `${index * 30}ms`
  };
};

onMounted(async () => {
  if (!socketStore.isConnected) {
    await socketStore.connect();
  }
  checkRoomStatus();
  window.addEventListener('keydown', handleLobbyKeydown);

  socketStore.socket?.on('error', handleSocketError);
  socketStore.socket?.on('kicked', (data) => {
    toast.addToast(data.reason || t('you_were_kicked'), 'warning');
    gameStore.leaveGame();
  });
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleLobbyKeydown);
  if (timerInterval) clearInterval(timerInterval);
  socketStore.socket?.off('error', handleSocketError);
  socketStore.socket?.off('kicked');
});

const checkRoomStatus = async () => {
  isLoading.value = true;
  errorMessage.value = '';

  if (route.query.spectate === 'true') {
    socketStore.emit('adminSpectateGame', { gameId: urlGameId });
    socketStore.socket?.once('spectateSuccess', () => {
      isLoading.value = false;
    });
    return;
  }

  try {
    const res = await fetch(`/api/public/game/${urlGameId}/status`);
    if (!res.ok) {
      errorMessage.value = t('error_game_not_found');
      isLoading.value = false;
      return;
    }
    gameInfo.value = await res.json();
  } catch (e) {
    errorMessage.value = t('error_unknown');
    isLoading.value = false;
    return;
  }

  if (!gameInfo.value) return;

  const status = gameInfo.value.status;

  if (isPlayerInGame.value || gameStore.gameStatus === 'playing') {
    socketStore.emit('getLobbyState', { gameId: urlGameId });
    isLoading.value = false;
    return;
  }

  if (status === 'waiting') {
    const name = authStore.isAuthenticated ? undefined : `Guest ${Math.floor(Math.random() * 1000)}`;
    gameStore.initListeners();
    socketStore.emit('joinLobby', {
      gameId: urlGameId,
      playerName: name
    });
    const joinTimer = setTimeout(() => {
      if (isLoading.value) {
        errorMessage.value = t('error_lobby_not_found');
        isLoading.value = false;
      }
    }, 5000);
    socketStore.socket?.once('joinSuccess', () => {
      clearTimeout(joinTimer);
      isLoading.value = false;
    });
    socketStore.socket?.once('error', (err) => {
      if (err.i18nKey) {
        clearTimeout(joinTimer);
        errorMessage.value = t(err.i18nKey);
        isLoading.value = false;
      }
    });
  } else if (status === 'in_progress') {
    gameStore.attemptReconnect(urlGameId);
    const reconnectTimer = setTimeout(() => {
      if (isLoading.value) {
        errorMessage.value = t('error_reconnect_failed');
        isLoading.value = false;
        socketStore.socket?.off('reconnectFailed', onReconnectFailed);
        socketStore.socket?.off('joinSuccess', onJoinSuccess);
      }
    }, 5000);

    const onJoinSuccess = () => {
      clearTimeout(reconnectTimer);
      isLoading.value = false;
      socketStore.socket?.off('reconnectFailed', onReconnectFailed);
      socketStore.socket?.off('joinSuccess', onJoinSuccess);
    };

    const onReconnectFailed = (data) => {
      clearTimeout(reconnectTimer);
      const key = (data && data.i18nKey) ? data.i18nKey : 'error_reconnect_failed';
      errorMessage.value = t(key);
      isLoading.value = false;
      socketStore.socket?.off('reconnectFailed', onReconnectFailed);
      socketStore.socket?.off('joinSuccess', onJoinSuccess);
    };

    socketStore.socket?.once('joinSuccess', onJoinSuccess);
    socketStore.socket?.once('reconnectFailed', onReconnectFailed);
  } else {
    errorMessage.value = t('error_game_not_found');
    isLoading.value = false;
  }
};

const handleSocketError = (err) => {
  isLoading.value = false;
  let msg = err.i18nKey ? t(err.i18nKey, err.options || {}) : (t(err.message) || t('error_unknown'));

  if (['error_game_not_found', 'error_lobby_not_found', 'error_room_full'].includes(err.i18nKey)) {
    errorMessage.value = msg;
  } else {
    toast.addToast(msg, 'error');
  }
};

const copyLink = () => {
  navigator.clipboard.writeText(currentUrl.value);
  toast.addToast(t('link_copied'), 'success');
};

const startGame = () => socketStore.emit('forceStartGame', { gameId: gameStore.gameId });
const tableArea = ref(null);
const flyingPlay = ref(null);
const lastMyPlayAt = ref(0);

const flyCard = (card, from) => {
  if (!from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const to = tableArea.value?.getBoundingClientRect();
  const ghost = reactive({
    card,
    style: {
      position: 'fixed',
      left: `${from.left}px`,
      top: `${from.top}px`,
      // Above the table (z-20), below the bottom controls (z-30) so a flying
      // card never covers the Take/Pass buttons.
      zIndex: 25,
      pointerEvents: 'none',
      opacity: 1,
      transition: 'all 0.45s cubic-bezier(0.22, 1, 0.36, 1)',
    },
  });
  flyingPlay.value = ghost;

  // Wait for the real card to appear on the table, then land exactly on it.
  const cardId = `${card.rank}-${card.suit}`;
  const startedAt = performance.now();
  const land = () => {
    const target = tableArea.value?.querySelector(`[data-card-id="${cardId}"]`)?.getBoundingClientRect();
    if (!target && performance.now() - startedAt < 400) {
      requestAnimationFrame(land);
      return;
    }
    const width = target ? target.width : from.width;
    const height = target ? target.height : from.height;
    const left = target ? target.left + target.width / 2 - width / 2
      : (to ? to.left + to.width / 2 - width / 2 : window.innerWidth / 2 - width / 2);
    const top = target ? target.top + target.height / 2 - height / 2
      : (to ? to.top + to.height / 2 - height / 2 : window.innerHeight / 2 - height / 2);
    ghost.style.left = `${left}px`;
    ghost.style.top = `${top}px`;
    ghost.style.transform = target ? 'rotate(0deg) scale(1)' : 'rotate(5deg) scale(1.15)';
    ghost.style.opacity = 0;
  };
  requestAnimationFrame(land);
  setTimeout(() => { if (flyingPlay.value === ghost) flyingPlay.value = null; }, 1000);
};

const onCardClick = (card, event) => {
  if (!gameStore.canPlayCard(card)) return;
  lastMyPlayAt.value = Date.now();
  flyCard(card, event?.currentTarget?.getBoundingClientRect());
  gameStore.makeMove(card);
};

// A card the opponent put on the table gets the same flight, from their seat.
watch(() => gameStore.tableCards.length, (length, previous) => {
  if (!length || length <= (previous || 0)) return;
  if (Date.now() - lastMyPlayAt.value < 1200) return;
  const seat = document.querySelector('[data-opponent-seat]')?.getBoundingClientRect();
  if (!seat) return;
  flyCard(gameStore.tableCards[length - 1], {
    left: seat.left + seat.width / 2 - 32,
    top: seat.top + seat.height / 2 - 48,
    width: 64,
    height: 96,
  });
});
const handFanStyle = (index) => {
  const offset = index - (gameStore.myCards.length - 1) / 2;
  return { '--rot': `${offset * 1.6}deg`, '--lift': `${Math.abs(offset) ** 2 * 0.9}px` };
};
// Overlap the hand just enough that every card fits on screen, so no card is
// clipped by a scroll container and the hand stays centered.
const handOverlap = computed(() => {
  const count = gameStore.myCards.length;
  if (count <= 1) return '0px';
  const cardWidth = window.innerWidth >= 768 ? 96 : (window.innerWidth >= 640 ? 80 : 64);
  const available = Math.min(window.innerWidth - 32, 760) - cardWidth;
  const step = Math.min(cardWidth * 0.62, available / (count - 1));
  return `${Math.round(step - cardWidth)}px`;
});
const tablePairs = computed(() => {
  const pairs = [];
  for (let i = 0; i < gameStore.tableCards.length; i += 2) {
    pairs.push({ attack: gameStore.tableCards[i], defense: gameStore.tableCards[i + 1] || null });
  }
  return pairs;
});
const pairKey = (pair) => `${pair.attack.rank}-${pair.attack.suit}`;
const onDealingFinished = () => gameStore.stopDealingAnimation();

const openAddFriend = (nickname) => {
  friendsStore.searchQuery = nickname;
  friendsStore.searchUsers(nickname);
  friendsModalTab.value = 'search';
  isFriendsOpen.value = true;
};

const openFriendsList = () => {
  friendsModalTab.value = 'friends';
  isFriendsOpen.value = true;
};

const updateSettings = () => {
  socketStore.emit('updateLobbySettings', {
    gameId: urlGameId,
    settings: {
      maxPlayers: localMaxPlayers.value,
      deckSize: localDeckSize.value,
      turnDuration: localTurnDuration.value
    }
  });
};

const kickPlayer = (playerId) => {
  if (confirm(t('confirm_kick'))) {
    socketStore.emit('kickPlayer', { gameId: urlGameId, playerIdToKick: playerId });
  }
};

watch(() => gameStore.settings, (newSettings) => {
  if (newSettings) {
    localMaxPlayers.value = newSettings.maxPlayers;
    localDeckSize.value = newSettings.deckSize;
    localTurnDuration.value = newSettings.turnDuration !== undefined ? newSettings.turnDuration : 60;
  }
}, { immediate: true, deep: true });

watch(() => gameStore.gameStatus, (newStatus) => {
  if (newStatus !== 'lobby') isLoading.value = false;
});

watch(() => gameStore.players, (val) => {
  if (val && val.length > 0 && gameStore.gameStatus === 'lobby') isLoading.value = false;
});

watch(() => gameStore.turnDeadline, (deadline) => {
  if (timerInterval) clearInterval(timerInterval);
  if (!deadline) { timerProgress.value = 0; return; }

  const totalDuration = (gameStore.settings?.turnDuration || 60) * 1000;

  timerInterval = setInterval(() => {
    const now = Date.now();
    const left = deadline - now;
    if (left <= 0) {
      timerProgress.value = 0;
      clearInterval(timerInterval);
    } else {
      timerProgress.value = Math.min(100, (left / totalDuration) * 100);
    }
  }, 100);
}, { immediate: true });

const botDifficulty = ref('medium');

const addBot = () => {
  console.log(`📤 Emitting addBot: gameId=${urlGameId}, difficulty=${botDifficulty.value}`);

  socketStore.emit('addBot', {
    gameId: urlGameId,
    difficulty: botDifficulty.value
  });
};
</script>

<template>
  <div
    class="h-[100dvh] w-full flex flex-col relative overflow-hidden font-sans bg-background select-none touch-manipulation">

    <div v-if="!isGameStarted" class="relative flex min-h-0 flex-1 flex-col overflow-hidden">

      <header class="relative z-20 flex items-center justify-between px-3 pb-1 pt-3">
        <div class="flex items-center gap-2">
          <button @click="gameStore.leaveGame"
            class="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/10 hover:text-white active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('leave_lobby')">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <span class="font-mono text-xl font-bold uppercase tracking-[0.25em] text-primary md:text-2xl">{{ urlGameId }}</span>
        </div>
        <div class="flex items-center gap-2">
          <button v-if="authStore.isAuthenticated" @click="openFriendsList"
            class="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/10 hover:text-white active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('invite_button')">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
            </svg>
          </button>
          <button @click="copyLink"
            class="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/10 hover:text-white active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('copy_link')">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
            </svg>
          </button>
        </div>
      </header>

      <main class="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-4">
        <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <span class="suit-float suit-1">♠</span>
          <span class="suit-float suit-2">♥</span>
          <span class="suit-float suit-3">♦</span>
          <span class="suit-float suit-4">♣</span>
        </div>

        <div v-if="errorMessage" class="relative text-center">
          <p class="mb-1 text-base font-bold text-error">{{ errorMessage }}</p>
          <p class="mb-5 text-xs text-on-surface-variant">{{ $t('error_lobby_not_found') }}</p>
          <router-link to="/"
            class="inline-block rounded-xl bg-primary px-8 py-2.5 font-bold text-on-primary shadow-lg shadow-primary/20 transition hover:bg-[#00A891] active:scale-95">
            ← {{ $t('go_home') }}
          </router-link>
        </div>

        <div v-else-if="isLoading" class="relative flex justify-center py-10">
          <ShufflingLoader />
        </div>

        <template v-else>
          <div class="wait-fan relative mb-6 h-24 w-44" aria-hidden="true">
            <div class="wait-card wait-card-1"></div>
            <div class="wait-card wait-card-2"></div>
            <div class="wait-card wait-card-3"></div>
          </div>

          <h1 class="relative text-center text-2xl font-extrabold tracking-tight text-white md:text-3xl">
            {{ $t('waiting_for_others') }}<span class="waiting-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
          </h1>
          <p class="relative mt-1 text-sm text-on-surface-variant">
            {{ gameStore.players.length }} / {{ maxPlayers }}
          </p>

          <div class="relative mt-6 flex max-w-xs flex-wrap items-center justify-center gap-3">
            <TransitionGroup name="seat">
              <div v-for="p in gameStore.players" :key="p.id"
                class="seat relative flex h-12 w-12 items-center justify-center rounded-full border text-sm font-bold"
                :class="p.id === gameStore.hostId
                  ? 'border-primary/60 bg-primary/15 text-primary'
                  : (p.isBot ? 'border-cyan-400/30 bg-cyan-400/10 text-cyan-300' : 'border-white/15 bg-white/5 text-white')">
                <span>{{ p.name[0] }}</span>
                <svg v-if="p.id === gameStore.hostId" class="absolute -right-1 -top-1 h-4 w-4 text-primary"
                  viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M3 8l4 4 5-6 5 6 4-4-2 11H5L3 8z" />
                </svg>
                <span v-if="p.id === gameStore.playerId"
                  class="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-primary px-1.5 text-[8px] font-bold uppercase text-on-primary">
                  {{ $t('you_label') }}
                </span>
              </div>
            </TransitionGroup>
            <div v-for="n in emptySeats" :key="'empty-' + n"
              class="seat-empty flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-white/15 text-lg text-white/25"
              aria-hidden="true">+</div>
          </div>
        </template>
      </main>

      <div v-if="!isLoading && !errorMessage" class="relative z-20 w-full px-4 pb-1">
        <div class="mx-auto flex w-full max-w-sm flex-col items-center gap-2">
          <button v-if="gameStore.isHost" @click="startGame" :disabled="gameStore.players.length < 2"
            class="w-full rounded-2xl bg-primary py-3.5 font-bold text-on-primary shadow-lg shadow-primary/20 transition hover:bg-[#00A891] hover:shadow-primary/40 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {{ $t('start_game_button') }}
          </button>
          <p v-else class="py-2 text-center text-xs text-on-surface-variant">{{ $t('waiting_for_host') }}</p>

          <button @click="sheetOpen = !sheetOpen" :aria-expanded="sheetOpen" aria-controls="lobby-sheet"
            class="flex h-11 w-11 items-center justify-center rounded-full text-white/60 transition hover:bg-white/5 hover:text-white active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="$t('settings_title')">
            <svg class="h-5 w-5 transition-transform duration-300" :class="{ 'rotate-180': sheetOpen }"
              fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
            </svg>
          </button>
        </div>
      </div>

      <Transition name="sheet">
        <section v-if="sheetOpen && !isLoading && !errorMessage" id="lobby-sheet"
          class="absolute bottom-0 left-0 right-0 z-40 mx-auto max-h-[82dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border-t border-white/10 bg-surface/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-md">
          <div class="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20"></div>

          <div class="mb-3 flex items-center gap-2">
            <h2 class="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">{{ $t('settings_title') }}</h2>
            <div class="flex-1 border-t border-outline/20"></div>
            <button @click="sheetOpen = false"
              class="flex h-11 w-11 items-center justify-center rounded-lg text-on-surface-variant transition hover:bg-white/10 hover:text-white active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
              :aria-label="$t('close_button')">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div class="rounded-xl border border-white/5 bg-black/20 p-2.5">
              <div class="text-[10px] text-on-surface-variant">{{ $t('game_mode_label') }}</div>
              <div class="text-sm font-bold text-primary">{{ $t('game_mode_' + (gameStore.settings?.gameMode || 'podkidnoy')) }}</div>
            </div>
            <label class="rounded-xl border border-white/5 bg-black/20 p-2.5">
              <span class="block text-[10px] text-on-surface-variant">{{ $t('players_count_label') }}</span>
              <select v-if="gameStore.isHost" @change="updateSettings" v-model="localMaxPlayers"
                class="mt-0.5 w-full cursor-pointer appearance-none rounded-lg border border-outline/30 bg-black/40 px-2 py-0.5 text-sm font-bold text-white outline-none focus-visible:outline-2 focus-visible:outline-primary">
                <option :value="2" class="bg-surface">2</option>
                <option :value="3" class="bg-surface">3</option>
                <option :value="4" class="bg-surface">4</option>
              </select>
              <span v-else class="text-sm font-bold text-white">{{ gameStore.settings?.maxPlayers || 2 }}</span>
            </label>
            <label class="rounded-xl border border-white/5 bg-black/20 p-2.5">
              <span class="block text-[10px] text-on-surface-variant">{{ $t('deck_size_label') }}</span>
              <select v-if="gameStore.isHost" @change="updateSettings" v-model="localDeckSize"
                class="mt-0.5 w-full cursor-pointer appearance-none rounded-lg border border-outline/30 bg-black/40 px-2 py-0.5 text-sm font-bold text-white outline-none focus-visible:outline-2 focus-visible:outline-primary">
                <option :value="24" class="bg-surface">24</option>
                <option :value="36" class="bg-surface">36</option>
                <option :value="52" class="bg-surface">52</option>
              </select>
              <span v-else class="text-sm font-bold text-white">{{ gameStore.settings?.deckSize || 36 }}</span>
            </label>
            <label class="rounded-xl border border-white/5 bg-black/20 p-2.5">
              <span class="block text-[10px] text-on-surface-variant">{{ $t('time_limit_label') }}</span>
              <select v-if="gameStore.isHost" @change="updateSettings" v-model="localTurnDuration"
                class="mt-0.5 w-full cursor-pointer appearance-none rounded-lg border border-outline/30 bg-black/40 px-2 py-0.5 text-sm font-bold text-white outline-none focus-visible:outline-2 focus-visible:outline-primary">
                <option :value="15" class="bg-surface">{{ $t('time_15s') }}</option>
                <option :value="30" class="bg-surface">{{ $t('time_30s') }}</option>
                <option :value="60" class="bg-surface">{{ $t('time_60s') }}</option>
                <option :value="0" class="bg-surface">{{ $t('time_unlimited') }}</option>
              </select>
              <span v-else class="text-sm font-bold text-white">
                {{ gameStore.settings?.turnDuration === 0 ? '∞' : (gameStore.settings?.turnDuration || 60) + 's' }}
              </span>
            </label>
            <div v-if="gameStore.settings?.betAmount > 0" class="rounded-xl border border-white/5 bg-black/20 p-2.5">
              <div class="text-[10px] text-on-surface-variant">{{ $t('bet_amount_label') }}</div>
              <div class="text-sm font-bold text-primary">{{ gameStore.settings?.betAmount }}</div>
            </div>
          </div>

          <div v-if="gameStore.isHost && gameStore.players.length < localMaxPlayers"
            class="mt-3 rounded-xl border border-white/5 bg-black/20 p-2.5">
            <div class="flex gap-2">
              <label class="flex min-w-0 flex-1 items-center gap-2">
                <span class="shrink-0 text-[10px] uppercase text-on-surface-variant">Bot</span>
                <select v-model="botDifficulty"
                  class="min-w-0 flex-1 cursor-pointer appearance-none rounded-xl border border-outline/20 bg-black/40 px-3 py-2 text-xs text-white outline-none focus-visible:outline-2 focus-visible:outline-primary">
                <option value="child">Child</option>
                <option value="beginner">Beginner</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
                <option value="impossible">Impossible</option>
                </select>
              </label>
              <button @click="addBot"
                class="flex min-h-11 items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 text-xs font-bold text-primary transition hover:bg-primary/20 active:scale-95">
                <span aria-hidden="true">+</span> Bot
              </button>
            </div>
          </div>

          <div class="mt-3 flex gap-2">
            <input type="text" :value="currentUrl" readonly :aria-label="$t('copy_link')"
              class="min-h-11 w-full min-w-0 flex-1 truncate rounded-xl border border-outline/30 bg-black/20 px-3.5 text-xs text-white focus:outline-none md:text-sm">
            <button @click="copyLink"
              class="flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-outline/30 bg-black/20 px-3 transition hover:bg-white/10 active:scale-90"
              :aria-label="$t('invite_button')">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
              </svg>
            </button>
            <button v-if="authStore.isAuthenticated" @click="openFriendsList"
              class="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border border-outline/30 bg-black/20 px-3.5 text-xs font-bold text-white transition hover:bg-white/10 active:scale-90">
              {{ $t('invite_button') }}
            </button>
          </div>

          <ul class="mt-3 space-y-1.5">
            <li v-for="p in gameStore.players" :key="p.id"
              class="group flex items-center justify-between rounded-xl border bg-black/20 p-2.5 transition-colors"
              :class="p.id === gameStore.hostId ? 'border-primary/20' : 'border-white/5 hover:border-white/10'">

              <div class="flex min-w-0 items-center gap-2.5">
                <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-bold"
                  :class="p.id === gameStore.hostId ? 'border-primary/30 bg-primary/20 text-primary' : (p.isBot ? 'border-cyan-500/20 bg-cyan-500/10 text-cyan-400' : 'border-white/10 bg-white/5 text-white')">
                  <span>{{ p.name[0] }}</span>
                </div>
                <div class="flex min-w-0 flex-col">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm font-medium"
                      :class="p.isBot ? 'text-cyan-400' : (p.id === gameStore.hostId ? 'text-primary' : 'text-white')">{{ p.name }}</span>
                    <svg v-if="p.isVerified" class="h-3 w-3 shrink-0 text-blue-400" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span v-if="p.streak > 3" class="shrink-0 rounded border border-amber-400/20 bg-amber-400/10 px-1 text-[10px] font-bold text-amber-400">{{ p.streak }}×</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span v-if="p.id === gameStore.playerId" class="text-[10px] text-primary">{{ $t('you_label') }}</span>
                    <span v-if="p.id === gameStore.hostId && p.id !== gameStore.playerId" class="text-[10px] text-primary/60">{{ $t('tooltip_host') }}</span>
                    <span v-if="p.isBot" class="text-[10px] text-cyan-400/60">Bot</span>
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <button v-if="p.id !== gameStore.playerId && authStore.isAuthenticated && !p.isBot"
                  @click="openAddFriend(p.name)"
                  class="flex h-11 w-11 items-center justify-center rounded-lg bg-white/5 text-on-surface-variant transition hover:bg-primary hover:text-white active:scale-90 md:h-8 md:w-8 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                  :title="$t('tooltip_add_friend')" :aria-label="$t('tooltip_add_friend')">
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                  </svg>
                </button>
                <button v-if="gameStore.isHost && p.id !== gameStore.playerId" @click="kickPlayer(p.id)"
                  class="flex h-11 w-11 items-center justify-center rounded-lg bg-white/5 text-error transition hover:bg-error/20 active:scale-90 md:h-8 md:w-8 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                  :title="$t('kick_player')" :aria-label="$t('kick_player')">
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>
            </li>
          </ul>

          <button @click="gameStore.leaveGame"
            class="mt-3 min-h-11 w-full rounded-xl border border-outline/30 bg-black/20 py-3 font-bold text-on-surface-variant transition hover:bg-white/5 hover:text-white active:scale-[0.98]">
            {{ $t('leave_lobby') }}
          </button>
        </section>
      </Transition>
    </div>

    <div v-else class="flex flex-col h-full w-full relative">
      <div class="pointer-events-none absolute inset-0 z-0 shadow-[inset_0_0_120px_rgba(0,0,0,0.45)]"></div>

      <div v-if="gameStore.turnDeadline" class="absolute left-0 top-0 z-10 h-1.5 w-full pointer-events-none">
        <div class="h-full rounded-r-full transition-all duration-100 ease-linear" :class="{
          'bg-emerald-400': isTimerMine && timerProgress > 50,
          'bg-amber-400': isTimerMine && timerProgress <= 50 && timerProgress > 20,
          'bg-rose-400': isTimerMine && timerProgress <= 20,
          'bg-blue-400/50': !isTimerMine
        }" :style="{ width: timerProgress + '%' }">
        </div>
      </div>

      <DealingAnimation v-if="gameStore.isDealing" :trump-card="gameStore.trumpCard" @finished="onDealingFinished" />

      <div class="grid grid-rows-[auto_1fr_auto] h-full w-full transition-opacity duration-300 pb-safe"
        :class="gameStore.isDealing ? 'opacity-0 pointer-events-none' : 'opacity-100'">

        <div class="w-full px-2 pt-2 pb-1 shrink-0 flex items-start" :class="opponentsGridClass">
          <div v-for="(opp, oppIdx) in opponents" :key="opp.id" data-opponent-seat
            class="flex flex-col items-center relative group transition-all min-w-[4rem] md:min-w-[6rem]">
            <div
              class="w-10 h-10 md:w-16 md:h-16 rounded-full flex items-center justify-center text-white font-bold text-sm md:text-xl border-2 md:border-4 transition-all z-10 bg-surface shadow-md relative"
              :class="{ 'border-primary ring-2 ring-primary/50 ring-offset-2 ring-offset-background scale-105': opp.id === gameStore.turnPlayerId, 'border-white/10': opp.id !== gameStore.turnPlayerId, 'opacity-50 grayscale': gameStore.disconnectedPlayers[opp.id] }">
              {{ opp.name[0] }}
              <svg v-if="gameStore.attackerId === opp.id"
                class="absolute -bottom-1 -right-1 z-20 h-4 w-4 text-amber-400 md:h-5 md:w-5" viewBox="0 0 24 24"
                fill="currentColor" aria-hidden="true">
                <path d="M18.5 2.5 21.5 5.5 11 16l-3-3L18.5 2.5zM7 14l3 3-5 5-3-3 5-5z" />
              </svg>
              <svg v-if="gameStore.defenderId === opp.id"
                class="absolute -bottom-1 -right-1 z-20 h-4 w-4 text-sky-300 md:h-5 md:w-5" viewBox="0 0 24 24"
                fill="currentColor" aria-hidden="true">
                <path d="M12 2l8 3v7c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V5l8-3z" />
              </svg>
            </div>
            <div class="mt-1 flex w-full max-w-full justify-center rounded-full bg-black/50 px-1.5 py-0.5 z-30">
              <p class="text-white text-[10px] md:text-xs font-medium truncate text-center leading-tight flex-1">{{
                opp.name }}</p>
              <span v-if="gameStore.disconnectedPlayers[opp.id]" class="ml-1 text-xs font-bold text-white/60">{{
                gameStore.disconnectedPlayers[opp.id] }}</span>
              <svg v-if="opp.isVerified" class="w-3 h-3 text-blue-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span v-if="opp.streak > 3" class="shrink-0 text-[10px] font-bold text-amber-400/90">{{ opp.streak
                }}×</span>
            </div>
            <transition-group tag="div" name="opp-cards"
              class="flex justify-center items-end relative w-full h-16 md:h-20 -mt-2">
              <div v-for="(n, idx) in (opp.cardCount || opp.cards?.length || 0)" :key="idx"
                class="absolute bottom-0 origin-bottom transition-transform"
                :style="getOpponentCardStyle(idx, (opp.cardCount || opp.cards?.length || 0))">
                <Card :is-back="true" :card-style="opp.cardBackStyle || 'default'"
                  class="w-8 h-12 md:w-12 md:h-16 shadow-md !rounded-lg border border-black/20 z-20" />
              </div>
            </transition-group>
          </div>
        </div>

        <div class="relative flex min-h-0 w-full items-center justify-center">
          <div
            class="absolute bottom-4 left-3 z-10 flex origin-bottom-left scale-[0.6] items-center md:bottom-8 md:left-8 md:scale-100">
            <Card v-if="gameStore.trumpCard" :rank="gameStore.trumpCard.rank" :suit="gameStore.trumpCard.suit"
              class="z-0 rotate-90 translate-x-12 opacity-100" />
            <div v-if="gameStore.deckCount > 0" class="relative z-10">
              <div class="absolute left-2 top-2 h-full w-full rounded-lg border border-black/30 bg-slate-800 md:rounded-xl"></div>
              <div class="absolute left-1 top-1 h-full w-full rounded-lg border border-black/30 bg-slate-700 md:rounded-xl"></div>
              <Card :is-back="true" class="relative shadow-xl" card-style="default" />
              <div
                class="absolute -bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-white/10 bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white">
                <transition name="count" mode="out-in">
                  <span :key="gameStore.deckCount" class="inline-block">{{ gameStore.deckCount }}</span>
                </transition>
              </div>
            </div>
            <div v-else
              class="absolute left-0 z-0 flex h-28 w-20 items-center justify-center rounded-xl border-2 border-dashed border-white/10 font-bold text-white/30">
              0</div>
          </div>

          <div ref="tableArea"
            class="relative z-20 flex h-full w-full max-w-4xl flex-wrap content-center items-center justify-center gap-3 gap-y-8 overflow-auto px-12 py-6 md:gap-6 md:px-40">
            <TransitionGroup name="table">
              <div v-for="pair in tablePairs" :key="pairKey(pair)" class="relative"
                :class="pair.defense ? 'mr-8 md:mr-14' : ''">
                <div :data-card-id="`${pair.attack.rank}-${pair.attack.suit}`">
                  <Card :rank="pair.attack.rank" :suit="pair.attack.suit" class="shadow-xl" />
                </div>
                <div v-if="pair.defense" class="absolute -right-6 top-4 md:-right-8 md:top-6"
                  :data-card-id="`${pair.defense.rank}-${pair.defense.suit}`">
                  <Card :rank="pair.defense.rank" :suit="pair.defense.suit" class="shadow-lg" />
                </div>
              </div>
            </TransitionGroup>
          </div>
        </div>

        <div class="shrink-0 flex flex-col items-center w-full pb-2 md:pb-4 gap-1 relative z-30">
          <div class="mb-1">
            <transition name="fade" mode="out-in">
              <div v-if="!gameStore.canPass && !gameStore.canTake"
                class="flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-4 py-1.5 text-xs text-white/90 md:text-sm"
                :key="gameStore.isMyTurn ? 'mine' : 'theirs'">
                <span class="h-2 w-2 shrink-0 rounded-full" :class="gameStore.isMyTurn ? 'bg-primary' : 'bg-white/40'"></span>
                <span v-if="!gameStore.isMyTurn">{{ gameStore.isAttacker ? $t('status_waiting') :
                  $t('status_opponent_turn') }}</span>
                <span v-else class="text-primary font-bold">{{ gameStore.isAttacker ? $t('status_your_turn') :
                  $t('status_defend') }}</span>
              </div>
            </transition>
          </div>
          <div v-if="gameStore.canPass || gameStore.canTake"
            class="relative z-20 mb-1 flex w-full justify-center gap-3 px-4">
              <transition name="pop"><button v-if="gameStore.canPass" @click="gameStore.passTurn"
                  class="min-h-11 rounded-xl border border-white/15 bg-white/10 px-6 py-2 text-sm font-semibold text-white transition hover:bg-white/20 active:scale-95 md:text-base">{{
                    $t('btn_pass') }}</button></transition>
              <transition name="pop"><button v-if="gameStore.canTake" @click="gameStore.takeCards"
                  class="min-h-11 rounded-xl border border-error/40 bg-error/80 px-6 py-2 text-sm font-semibold text-white transition hover:bg-error active:scale-95 md:text-base">{{
                    $t('btn_take') }}</button></transition>
          </div>
          <div class="w-full px-4 pb-2 pt-8">
            <div class="flex justify-center">
              <transition-group name="hand">
                <div v-for="(card, index) in gameStore.myCards" :key="`${card.rank}-${card.suit}`"
                  class="hand-card relative origin-bottom cursor-pointer"
                  :style="{ zIndex: Math.min(index, 19), marginLeft: index ? handOverlap : '0px', ...handFanStyle(index) }"
                  @click="onCardClick(card, $event)">
                  <Card :rank="card.rank" :suit="card.suit" :is-playable="gameStore.canPlayCard(card)"
                    :class="{ 'brightness-50 grayscale-[0.5]': !gameStore.canPlayCard(card) && gameStore.isMyTurn }" />
                </div>
              </transition-group>
            </div>
          </div>
        </div>
      </div>
    </div>

    <GameOverModal />
    <GameChat />
    <MusicPlayer />
    <FriendsModal :is-open="isFriendsOpen" :initial-tab="friendsModalTab" @close="isFriendsOpen = false" />
    <div v-if="flyingPlay" class="pointer-events-none" :style="flyingPlay.style">
      <Card :rank="flyingPlay.card.rank" :suit="flyingPlay.card.suit" />
    </div>
  </div>
</template>

<style scoped>
.animate-fade-in {
  animation: fadeIn 0.5s ease-out;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(20px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}

.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}

.hand-card {
  transform: rotate(var(--rot, 0deg)) translateY(var(--lift, 0px));
  transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.hand-card:hover {
  transform: rotate(0deg) translateY(-24px) scale(1.08);
  z-index: 50;
}

.hand-enter-active {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.25s;
}

.hand-leave-active {
  position: absolute;
  transition: transform 0.3s ease-in, opacity 0.25s;
}

.hand-enter-from {
  opacity: 0;
  transform: translateY(60px) scale(0.8);
}

.hand-leave-to {
  opacity: 0;
  transform: translateY(-30px) scale(0.7);
}

.hand-move {
  transition: transform 0.35s ease;
}

.table-enter-active {
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.25s;
}

.table-leave-active {
  position: absolute;
  transition: transform 0.3s ease-in, opacity 0.25s;
}

/* No translate here: the card's center must not move while the played-card
   ghost is measuring it, or the ghost lands off target. */
.table-enter-from {
  opacity: 0;
  transform: scale(0.8) rotate(-4deg);
}

.table-leave-to {
  opacity: 0;
  transform: translateY(-18px) scale(0.8);
}

.table-move {
  transition: transform 0.3s ease;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

.count-enter-active,
.count-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.count-enter-from {
  opacity: 0;
  transform: translateY(-6px);
}

.count-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.pop-enter-active {
  transition: all 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.pop-leave-active {
  transition: all 0.2s ease-in;
}

.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: scale(0.5);
}

.opp-cards-enter-active,
.opp-cards-leave-active {
  transition: all 0.3s ease;
}

.opp-cards-enter-from,
.opp-cards-leave-to {
  opacity: 0;
  transform: scale(0);
}

.wait-fan {
  perspective: 600px;
}

.wait-card {
  position: absolute;
  left: 50%;
  top: 50%;
  height: 84px;
  width: 58px;
  margin-left: -29px;
  margin-top: -42px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: linear-gradient(155deg, #3b4148 0%, #23262b 70%);
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.35);
  transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
  animation: deal-in 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
}

.wait-card::after {
  content: '';
  position: absolute;
  inset: 6px;
  border-radius: 4px;
  border: 1px solid rgba(0, 191, 165, 0.25);
  background: repeating-linear-gradient(45deg, transparent 0 5px, rgba(0, 191, 165, 0.12) 5px 6px);
}

.wait-card-1 {
  transform: rotate(-14deg) translate(-20px, 4px);
  animation-delay: 0.05s;
}

.wait-card-2 {
  z-index: 2;
  animation-delay: 0.15s;
}

.wait-card-3 {
  transform: rotate(14deg) translate(20px, 4px);
  animation-delay: 0.25s;
}

.wait-fan:hover .wait-card-1 {
  transform: rotate(-22deg) translate(-30px, 4px);
}

.wait-fan:hover .wait-card-3 {
  transform: rotate(22deg) translate(30px, 4px);
}

@keyframes deal-in {
  from {
    opacity: 0;
    transform: translateY(-40px) rotate(0deg) scale(0.9);
  }
}

.suit-float {
  position: absolute;
  font-size: 64px;
  color: rgba(255, 255, 255, 0.045);
  user-select: none;
  animation: suit-in 0.9s ease-out both;
}

.suit-1 {
  left: 8%;
  top: 18%;
  animation-delay: 0.1s;
}

.suit-2 {
  right: 10%;
  top: 26%;
  font-size: 48px;
  animation-delay: 0.2s;
}

.suit-3 {
  left: 16%;
  bottom: 18%;
  font-size: 40px;
  animation-delay: 0.3s;
}

.suit-4 {
  right: 14%;
  bottom: 12%;
  font-size: 56px;
  animation-delay: 0.4s;
}

@keyframes suit-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.96);
  }
}

.waiting-dots span {
  animation: dot-blink 1.4s infinite;
}

.waiting-dots span:nth-child(2) {
  animation-delay: 0.2s;
}

.waiting-dots span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes dot-blink {

  0%,
  60%,
  100% {
    opacity: 0.25;
  }

  30% {
    opacity: 1;
  }
}

.seat-enter-active {
  transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.3s;
}

.seat-leave-active {
  position: absolute;
  transition: transform 0.25s ease-in, opacity 0.25s;
}

.seat-enter-from,
.seat-leave-to {
  opacity: 0;
  transform: scale(0.4);
}

.seat-move {
  transition: transform 0.35s ease;
}

.seat-empty {
  animation: seat-breathe 2.4s ease-in-out 2;
}

@keyframes seat-breathe {

  0%,
  100% {
    opacity: 0.55;
    transform: scale(1);
  }

  50% {
    opacity: 0.95;
    transform: scale(1.06);
  }
}

.sheet-enter-active,
.sheet-leave-active {
  transition: transform 0.32s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.25s;
}

.sheet-enter-from,
.sheet-leave-to {
  transform: translateY(100%);
  opacity: 0.5;
}

@media (prefers-reduced-motion: reduce) {

  .wait-card,
  .suit-float,
  .seat-empty,
  .waiting-dots span {
    animation: none !important;
  }

  .wait-card,
  .seat-enter-active,
  .seat-leave-active,
  .seat-move,
  .sheet-enter-active,
  .sheet-leave-active {
    transition: none !important;
  }
}
</style>
