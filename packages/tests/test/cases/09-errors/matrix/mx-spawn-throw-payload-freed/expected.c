#include "runtime.h"

typedef struct { TscError _base; } AppError;
static AppError AppError_new(String msg) { AppError s = {0}; s._base.message = msg; return s; }

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { Result_void_AppError result; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    String _arg_0 = tsc_string_concat(STR_LIT("worker failed: "), STR_LIT("disk"));
    env->result = (Result_void_AppError){.ok = false, .error = AppError_new(_arg_0)};
    return NULL;
}

typedef struct {
    int32_t _state; int _result; bool _done;
    tsc_thread_t _t_0;
    _spawn_0_env * _env_0;
} main_state;
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings()); {
            self->_env_0 = malloc(sizeof(_spawn_0_env));
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, self->_env_0);
            self->_state = 1;
        }
        case 1:
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            if (!self->_env_0->result.ok) {
                Result_void_AppError_free(&self->_env_0->result);
            }
            free(self->_env_0);
            (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
