#include "runtime.h"

typedef struct { TscError _base; } AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { Result_void_AppError result; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    String _arg_0 = tsc_string_concat(STR_LIT("worker failed: "), STR_LIT("disk"));
    AppError _thrown_1 = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    env->result = (Result_void_AppError){.ok = false, .error = _thrown_1};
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
            ;
            Result_void_AppError _try_err_2 = {0};
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            if (!self->_env_0->result.ok) {
                _try_err_2 = (Result_void_AppError){.ok = false, .error = self->_env_0->result.error};
                free(self->_env_0);
                goto _catch_2;
            }
            free(self->_env_0);
            goto _after_2;
            _catch_2: {
                AppError e = _try_err_2.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_void_AppError_free(&_try_err_2);
            }
            _after_2: ;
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
