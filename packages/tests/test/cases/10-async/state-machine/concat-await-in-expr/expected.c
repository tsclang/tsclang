#include "runtime.h"

typedef struct { int32_t _state; String _result; bool _done; } get_state;

static void get_poll(get_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = STR_LIT("data");
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; String _result; bool _done;
    String url;
    String _aw_0;
    get_state _await_0;
} fetch2_state;

static void fetch2_poll(fetch2_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_retain(self->url);
            self->_await_0 = (get_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            get_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->_aw_0 = self->_await_0._result;
            self->_result = tsc_string_concat(self->_aw_0, STR_LIT("!"));
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->url);
            tsc_string_release(self->_aw_0);
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    String _aw_0;
    fetch2_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (fetch2_state){0};
            self->_await_0.url = STR_LIT("u");
            self->_state = 1;
            /* fall through */
        case 1:
            fetch2_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->_aw_0 = self->_await_0._result;
            tsc_out_string(self->_aw_0);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->_aw_0);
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
