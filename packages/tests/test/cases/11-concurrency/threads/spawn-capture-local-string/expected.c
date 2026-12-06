#include "runtime.h"

typedef struct { String msg; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    tsc_out_string(env->msg);
    tsc_out_ch('\n');
    tsc_string_release(env->msg);
    free(env);
    return NULL;
}

void work(void) {
    const String msg = STR_LIT("sync-hello");
    _spawn_0_env *_env_0 = malloc(sizeof(_spawn_0_env));
    _env_0->msg = msg;
    tsc_string_retain(_env_0->msg);
    tsc_thread_t t = tsc_thread_spawn(_spawn_0_fn, _env_0);
    tsc_thread_join(t);
    tsc_string_release(msg);
}

int main(void) {
    TSC_INIT();
    work();
    return 0;
}
