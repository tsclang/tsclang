#include "runtime.h"

typedef struct { TscError _base; } AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

typedef struct { int32_t _state; Result_string_AppError _result; bool _done; String tag; bool fail; } mk2_state;

static void mk2_poll(mk2_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->tag);
            if (self->fail) {
                String _arg_0 = tsc_string_concat(STR_LIT("boom: "), self->tag);
                self->_result = (Result_string_AppError){.ok = false, .error = AppError_new(_arg_0)};
                tsc_string_release(_arg_0);
                goto _cleanup;
            }
            self->_result = (Result_string_AppError){.ok = true, .value = tsc_string_concat(STR_LIT("v: "), self->tag)};
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->tag);
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    String a;
    String b;
    mk2_state _await_0;
    mk2_state _await_1;
} churn_state;
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_string_AppError_free(Result_string_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

static void churn_poll(churn_state *self) {
    switch (self->_state) {
        case 0:
            int32_t i = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(i < 3)) { goto for_1_end; }
            self->_await_0 = (mk2_state){0};
            self->_await_0.tag = STR_LIT("x");
            self->_await_0.fail = false;
            self->_await_1 = (mk2_state){0};
            self->_await_1.tag = STR_LIT("y");
            self->_await_1.fail = i == 1;
            self->_state = 2;
            /* fall through */
        case 2:
            mk2_poll(&self->_await_0);
            mk2_poll(&self->_await_1);
            if (!self->_await_0._done || !self->_await_1._done) return;
            if (!self->_await_0._result.ok) { if (self->_await_1._result.ok) { tsc_string_release(self->_await_1._result.value); }self->_await_1._result = self->_await_0._result; goto _catch_1; }
            if (!self->_await_1._result.ok) { if (self->_await_0._result.ok) { tsc_string_release(self->_await_0._result.value); }goto _catch_1; }
            tsc_string_release(self->a);
            self->a = self->_await_0._result.value;
            tsc_string_release(self->b);
            self->b = self->_await_1._result.value;
            tsc_out_string(self->a);
            tsc_out_ch('\n');
            tsc_out_string(self->b);
            tsc_out_ch('\n');
            goto _after_1;
            _catch_1: {
                AppError e = self->_await_1._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_string_AppError_free(&self->_await_1._result);
            }
            _after_1: ;
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->a);
            tsc_string_release(self->b);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; churn_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
            self->_await_0 = (churn_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            churn_poll(&self->_await_0);
            if (!self->_await_0._done) return;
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
