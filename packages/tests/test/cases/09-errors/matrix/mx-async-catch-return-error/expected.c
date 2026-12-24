#include "runtime.h"

typedef struct { TscError _base; } AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

typedef struct { int32_t _state; Result_void_AppError _result; bool _done; String path; } fail_state;

static void fail_poll(fail_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->path);
            String _arg_0 = tsc_string_concat(STR_LIT("cannot open: "), self->path);
            self->_result = (Result_void_AppError){.ok = false, .error = AppError_new(_arg_0)};
            tsc_string_release(_arg_0);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->path);
            self->_done = true;
            return;
    }
}

typedef struct { bool ok; union { AppError value; AppError error; }; } Result_AppError_AppError;

typedef struct { int32_t _state; Result_AppError_AppError _result; bool _done; String path; fail_state _await_0; } relay_state;
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

static void relay_poll(relay_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->path);
            self->_await_0 = (fail_state){0};
            self->_await_0.path = self->path;
            self->_state = 1;
            /* fall through */
        case 1:
            fail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_1;
            goto _after_1;
            _catch_1: {
                AppError e = self->_await_0._result.error;
                self->_result = (Result_AppError_AppError){.ok = true, .value = e};
                goto _cleanup;
            }
            _after_1: ;
            self->_result = (Result_AppError_AppError){.ok = true, .value = AppError_new(STR_LIT("unreachable"))};
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->path);
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    AppError e;
    relay_state _await_0;
} churn_state;
static void Result_AppError_AppError_free(Result_AppError_AppError *r) {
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
            self->_await_0 = (relay_state){0};
            self->_await_0.path = STR_LIT("a.txt");
            self->_state = 2;
            /* fall through */
        case 2:
            relay_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_2;
            AppError_free(&self->e);
            self->e = self->_await_0._result.value;
            tsc_out_string(self->e._base.message);
            tsc_out_ch('\n');
            goto _after_2;
            _catch_2: {
                (void)self->_await_0._result.error;
                tsc_out_str("outer\n");
                Result_AppError_AppError_free(&self->_await_0._result);
            }
            _after_2: ;
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            goto _cleanup;
        _cleanup:
            AppError_free(&self->e);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; churn_state _await_0; } main_state;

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
