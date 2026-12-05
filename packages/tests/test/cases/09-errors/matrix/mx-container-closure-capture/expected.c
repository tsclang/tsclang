#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

typedef struct { tsc_env_hdr _hdr; AppError *e; } _closure_2_env;

static void _closure_2_destroy(void *_env) {
    _closure_2_env *env = (_closure_2_env *)_env;
}

static String _closure_2_fn(_closure_2_env *env) {
    return tsc_string_concat(STR_LIT("!"), env->e->_base.message);
}

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String path) {
    String _arg_0 = tsc_string_concat(STR_LIT("cannot open: "), path);
    AppError _thrown_1 = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    return (Result_void_AppError){.ok = false, .error = _thrown_1};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_2 = fail_string(STR_LIT("a.txt"));
        if (!_res_2.ok) {
            AppError e = _res_2.error;
            _closure_2_env *shout_env = tsc_malloc(sizeof(_closure_2_env));
            *shout_env = (_closure_2_env){._hdr = {._refcount = 1, ._destroy = _closure_2_destroy}, .e = &e};
            tsc_closure shout = {.env = shout_env, .fn = (void*)_closure_2_fn};
            String _tmp_3 = ((String (*)(void *))shout.fn)(shout.env);
            tsc_out_string(_tmp_3);
            tsc_out_ch('\n');
            tsc_string_release(_tmp_3);
            tsc_env_release(shout_env);
        }
        Result_void_AppError_free(&_res_2);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
