<script setup>
import { onMounted, ref, computed, watch, onUnmounted } from 'vue';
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
const onCardClick = (card) => { if (gameStore.canPlayCard(card)) gameStore.makeMove(card); };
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
                <span v-if="p.isBot" aria-hidden="true">🤖</span>
                <span v-else>{{ p.name[0] }}</span>
                <span v-if="p.id === gameStore.hostId" class="absolute -right-1 -top-1 text-[11px]" aria-hidden="true">👑</span>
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
                  <span v-if="p.isBot">🤖</span>
                  <span v-else-if="p.id === gameStore.hostId">👑</span>
                  <span v-else>{{ p.name[0] }}</span>
                </div>
                <div class="flex min-w-0 flex-col">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm font-medium"
                      :class="p.isBot ? 'text-cyan-400' : (p.id === gameStore.hostId ? 'text-primary' : 'text-white')">{{ p.name }}</span>
                    <svg v-if="p.isVerified" class="h-3 w-3 shrink-0 text-blue-400" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span v-if="p.streak > 3" class="shrink-0 rounded border border-orange-500/20 bg-orange-500/10 px-1 text-[10px] font-bold text-orange-500">🔥{{ p.streak }}</span>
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

      <div v-if="gameStore.turnDeadline" class="w-full h-2 absolute top-0 left-0 z-0 pointer-events-none group">
        <div
          class="absolute top-3 left-1/2 -translate-x-1/2 text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity"
          :class="isTimerMine ? 'text-emerald-400' : 'text-blue-400'">
          {{ isTimerMine ? $t('your_time') : $t('opponent_time') }}
        </div>

        <div class="h-full transition-all duration-100 ease-linear shadow-[0_0_20px_currentColor]" :class="{
          'bg-emerald-500/60 shadow-emerald-500/40': isTimerMine && timerProgress > 50,
          'bg-amber-500/60 shadow-amber-500/40': isTimerMine && timerProgress <= 50 && timerProgress > 20,
          'bg-rose-500/60 shadow-rose-500/40': isTimerMine && timerProgress <= 20,
          'bg-blue-400/30 shadow-blue-400/10': !isTimerMine
        }" :style="{ width: timerProgress + '%' }">
        </div>
      </div>

      <DealingAnimation v-if="gameStore.isDealing" :trump-card="gameStore.trumpCard" @finished="onDealingFinished" />

      <div class="grid grid-rows-[auto_1fr_auto] h-full w-full transition-opacity duration-700 pb-safe"
        :class="gameStore.isDealing ? 'opacity-0 pointer-events-none' : 'opacity-100'">

        <div class="w-full px-2 pt-2 pb-1 shrink-0 flex items-start" :class="opponentsGridClass">
          <div v-for="(opp, oppIdx) in opponents" :key="opp.id"
            class="flex flex-col items-center relative group transition-all min-w-[4rem] md:min-w-[6rem]">
            <div
              class="w-10 h-10 md:w-16 md:h-16 rounded-full flex items-center justify-center text-white font-bold text-sm md:text-xl border-2 md:border-4 transition-all z-10 bg-surface shadow-md relative"
              :class="{ 'border-primary shadow-[0_0_15px_rgba(0,191,165,0.6)] scale-110': opp.id === gameStore.turnPlayerId, 'border-white/10': opp.id !== gameStore.turnPlayerId, 'opacity-50 grayscale': gameStore.disconnectedPlayers[opp.id] }">
              {{ opp.name[0] }}
              <div v-if="gameStore.disconnectedPlayers[opp.id]"
                class="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center text-2xl animate-pulse">
                ⏳</div>
              <div v-if="gameStore.attackerId === opp.id"
                class="absolute -bottom-1 -right-1 text-base md:text-2xl drop-shadow-md animate-bounce z-20">⚔️</div>
              <div v-if="gameStore.defenderId === opp.id"
                class="absolute -bottom-1 -right-1 text-base md:text-2xl drop-shadow-md animate-pulse z-20">🛡️</div>
            </div>
            <div
              class="mt-1 bg-black/40 px-1.5 py-0.5 rounded-full backdrop-blur-sm w-full flex justify-center max-w-full z-30">
              <p class="text-white text-[10px] md:text-xs font-medium truncate text-center leading-tight flex-1">{{
                opp.name }}</p>
              <span v-if="gameStore.disconnectedPlayers[opp.id]" class="text-orange-400 font-bold text-xs ml-1">{{
                gameStore.disconnectedPlayers[opp.id] }}</span>
              <svg v-if="opp.isVerified" class="w-3 h-3 text-blue-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span v-if="opp.streak > 3" class="text-[10px] text-orange-500 font-bold shrink-0">🔥{{ opp.streak
                }}</span>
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

        <div class="relative w-full flex items-center justify-center min-h-0">
          <div
            class="absolute left-2 top-1/2 -translate-y-1/2 flex items-center z-0 scale-[0.6] md:scale-100 origin-left">
            <Card v-if="gameStore.trumpCard" :rank="gameStore.trumpCard.rank" :suit="gameStore.trumpCard.suit"
              class="rotate-90 translate-x-12 opacity-100 z-0" />
            <div v-if="gameStore.deckCount > 0" class="relative z-10">
              <Card :is-back="true" class="shadow-xl" card-style="default" />
              <div
                class="absolute -bottom-6 left-1/2 -translate-x-1/2 text-white font-bold bg-black/60 px-2 rounded text-xs border border-white/10">
                {{ gameStore.deckCount }}</div>
            </div>
            <div v-else
              class="absolute left-0 text-white/30 font-bold border-2 border-dashed border-white/10 w-20 h-28 rounded-xl flex items-center justify-center z-0">
              0</div>
          </div>
          <div
            class="flex flex-wrap justify-center items-center content-center gap-2 md:gap-4 px-8 md:px-32 w-full h-full max-w-4xl gap-y-6 overflow-auto">
            <div v-for="(card, i) in gameStore.tableCards" :key="`${card.rank}-${card.suit}-${i}`"
              class="relative transition-all duration-300 transform scale-[0.85] sm:scale-100"
              :class="{ 'z-0 ml-1 md:ml-2': i % 2 === 0, 'z-10 -ml-10 md:-ml-16 -mt-4 md:-mt-8 rotate-6 shadow-xl': i % 2 !== 0 }">
              <Card :rank="card.rank" :suit="card.suit" />
            </div>
          </div>
        </div>

        <div class="shrink-0 flex flex-col items-center w-full pb-2 md:pb-4 gap-1 relative z-30">
          <div class="mb-1">
            <div v-if="!gameStore.canPass && !gameStore.canTake"
              class="px-3 py-1 bg-black/60 backdrop-blur text-white/90 rounded-full text-xs md:text-sm border border-white/10 animate-pulse">
              <span v-if="!gameStore.isMyTurn">{{ gameStore.isAttacker ? $t('status_waiting') :
                $t('status_opponent_turn') }}</span>
              <span v-else class="text-primary font-bold">{{ gameStore.isAttacker ? $t('status_your_turn') :
                $t('status_defend') }}</span>
            </div>
          </div>
          <div class="flex gap-4 w-full px-4 justify-center pointer-events-none h-0 relative z-20">
            <div class="absolute bottom-4 flex gap-4 pointer-events-auto">
              <transition name="pop"><button v-if="gameStore.canPass" @click="gameStore.passTurn"
                  class="px-6 py-2 bg-slate-600 text-white rounded-xl font-bold shadow-[0_0_15px_rgba(0,0,0,0.5)] active:scale-95 border-2 border-slate-400 text-sm md:text-base">{{
                    $t('btn_pass') }}</button></transition>
              <transition name="pop"><button v-if="gameStore.canTake" @click="gameStore.takeCards"
                  class="px-6 py-2 bg-red-500 text-white rounded-xl font-bold shadow-[0_0_15px_rgba(0,0,0,0.5)] active:scale-95 border-2 border-red-300 text-sm md:text-base">{{
                    $t('btn_take') }}</button></transition>
            </div>
          </div>
          <div class="w-full overflow-x-auto overflow-y-visible px-4 pb-2 pt-8 no-scrollbar touch-pan-x">
            <div class="flex justify-center min-w-max mx-auto px-4"
              :class="gameStore.myCards.length > 5 ? '-space-x-8 sm:-space-x-12' : '-space-x-4 sm:-space-x-8'">
              <transition-group name="hand">
                <div v-for="(card, index) in gameStore.myCards" :key="`${card.rank}-${card.suit}`"
                  class="transition-all duration-300 transform origin-bottom cursor-pointer relative hover:-translate-y-4 hover:!z-50 hover:scale-110"
                  :style="{ zIndex: index }" @click="onCardClick(card)">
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

.hand-enter-active,
.hand-leave-active {
  transition: all 0.4s ease;
}

.hand-enter-from {
  opacity: 0;
  transform: translateY(100px);
}

.hand-leave-to {
  opacity: 0;
  transform: translateY(-100px);
}

.hand-move {
  transition: transform 0.4s ease;
  position: relative;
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
