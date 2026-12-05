#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int _dummy; ErrA error; }; } Result_void_ErrA;

typedef struct { int32_t _state; Result_void_ErrA _result; bool _done; } fail_state;

static void fail_poll(fail_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_void_ErrA){.ok = false, .error = ErrA_new(STR_LIT("boom"))};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; fail_state _await_0; } main_state;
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
            int32_t n = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(n < 3)) { goto while_1_end; }
            n = n + 1;
            self->_await_0 = (fail_state){0};
            self->_state = 2;
            /* fall through */
        case 2:
            fail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            tsc_out_str("unreachable\n");
            goto _after_0;
            _catch_0: {
                (void)self->_await_0._result.error;
                if (n == 2) {
                    Result_void_ErrA_free(&self->_await_0._result);
                    goto case_1;
                } else {
                }
                Result_void_ErrA_free(&self->_await_0._result);
            }
            _after_0: ;
            self->_state = 1;
            goto case_1;
while_1_end:
            tsc_out_str("done\n");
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
