#include "runtime.h"

typedef struct { TscError _base; } AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

typedef struct { int32_t _state; Result_string_AppError _result; bool _done; String tag; } mk_state;

static void mk_poll(mk_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->tag);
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
    String t_data[2];
    Array_string t;
    mk_state _await_0;
    mk_state _await_1;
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
            self->_await_0 = (mk_state){0};
            self->_await_0.tag = STR_LIT("x");
            self->_await_1 = (mk_state){0};
            self->_await_1.tag = STR_LIT("y");
            self->_state = 2;
            /* fall through */
        case 2:
            mk_poll(&self->_await_0);
            mk_poll(&self->_await_1);
            if (!self->_await_0._done || !self->_await_1._done) return;
            if (!self->_await_0._result.ok) { if (self->_await_1._result.ok) { tsc_string_release(self->_await_1._result.value); }self->_await_1._result = self->_await_0._result; goto _catch_0; }
            if (!self->_await_1._result.ok) { if (self->_await_0._result.ok) { tsc_string_release(self->_await_0._result.value); }goto _catch_0; }
            tsc_string_release(self->t_data[0]);
            self->t_data[0] = self->_await_0._result.value;
            tsc_string_release(self->t_data[1]);
            self->t_data[1] = self->_await_1._result.value;
            self->t = (Array_string){.data = self->t_data, .length = 2, .capacity = 0};
            tsc_out_string(self->t.data[0]);
            tsc_out_ch('\n');
            tsc_out_string(self->t.data[1]);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                AppError e = self->_await_1._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_string_AppError_free(&self->_await_1._result);
            }
            _after_0: ;
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            goto _cleanup;
        _cleanup:
            tsc_array_free_string(&self->t);
            for (size_t _ci = 0; _ci < 2; _ci++) {
                tsc_string_release(self->t_data[_ci]);
            }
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
