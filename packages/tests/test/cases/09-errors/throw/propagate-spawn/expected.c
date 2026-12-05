#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_i32_AppError helper(void) {
    return (Result_i32_AppError){.ok = false, .error = AppError_new(STR_LIT("from helper"))};
}

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { Result_void_AppError result; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    Result_i32_AppError _res_0 = helper();
    if (!_res_0.ok) { env->result = (Result_void_AppError){.ok = false, .error = _res_0.error}; return NULL; }
    const int32_t v = _res_0.value;
    tsc_out_str("v\n");
    env->result = (Result_void_AppError){.ok = true};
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
        case 0: {
            self->_env_0 = malloc(sizeof(_spawn_0_env));
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, self->_env_0);
            self->_state = 1;
        }
        case 1:
            ;
            Result_void_AppError _try_err_1 = {0};
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            if (!self->_env_0->result.ok) {
                _try_err_1 = (Result_void_AppError){.ok = false, .error = self->_env_0->result.error};
                free(self->_env_0);
                goto _catch_1;
            }
            free(self->_env_0);
            goto _after_1;
            _catch_1: {
                AppError e = _try_err_1.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_void_AppError_free(&_try_err_1);
            }
            _after_1: ;
            tsc_out_str("joined\n");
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
