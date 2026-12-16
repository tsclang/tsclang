#include "runtime.h"

typedef struct { int32_t _state; String _result; bool _done; String name; } greet_state;

static void greet_poll(greet_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->name);
            self->_result = tsc_string_concat(STR_LIT("hi "), self->name);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->name);
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    String v1;
    String v2;
    greet_state _await_0;
    bool _aw_started_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            if (!self->_aw_started_0) {
                self->_await_0 = (greet_state){0};
                self->_await_0.name = STR_LIT("bob");
                self->_aw_started_0 = true;
            }
            self->_state = 1;
            /* fall through */
        case 1:
            greet_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->v1 = self->_await_0._result;
            if (!self->_aw_started_0) {
                self->_await_0 = (greet_state){0};
                self->_await_0.name = STR_LIT("bob");
                self->_aw_started_0 = true;
            }
            self->_state = 2;
            /* fall through */
        case 2:
            greet_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->v2 = self->_await_0._result;
            String _tmp_0 = tsc_string_concat(self->v1, self->v2);
            tsc_out_string(_tmp_0);
            tsc_out_ch('\n');
            tsc_string_release(_tmp_0);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->v1);
            tsc_string_release(self->v2);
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
