#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { int32_t _state; int _result; bool _done; } main_state;

typedef struct { bool ok; union { int _dummy; ErrA error; }; } Result_void_ErrA;
static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_ErrA_free(Result_void_ErrA *r) {
    if (!r->ok) {
        ErrA_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            ;
            Result_void_ErrA _try_err_0 = {0};
            if (1 == 1) {
                _try_err_0 = (Result_void_ErrA){.ok = false, .error = ErrA_new(STR_LIT("boom"))};
                goto _catch_0;
            }
            tsc_out_str("body\n");
            goto _after_0;
            _catch_0: {
                (void)_try_err_0.error;
                tsc_out_str("caught\n");
                Result_void_ErrA_free(&_try_err_0);
            }
            _after_0: ;
            tsc_out_str("after\n");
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
