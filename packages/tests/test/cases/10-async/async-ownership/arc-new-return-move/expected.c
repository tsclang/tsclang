#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

typedef struct {
    int32_t _state; Node * _result; bool _done;
    int32_t tag;
    Node * n;
} build_state;

static void build_poll(build_state *self) {
    switch (self->_state) {
        case 0:
            if (self->n != NULL) {
                tsc_arc_release(self->n);
            }
            self->n = tsc_arc_alloc(sizeof(Node));
            self->n->value = self->tag;
            self->_result = self->n;
            self->n = NULL;
            goto _cleanup;
        _cleanup:
            if (self->n != NULL) {
                tsc_arc_release(self->n);
            }
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    Node * r;
    build_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("arcs0=%u\n", (unsigned)tsc_debug_live_arcs());
            self->_await_0 = (build_state){0};
            self->_await_0.tag = 5;
            self->_state = 1;
            /* fall through */
        case 1:
            build_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->r = self->_await_0._result;
            String _tmp_0 = tsc_string_format("v=%d", self->r->value);
            tsc_out_string(_tmp_0);
            tsc_out_ch('\n');
            tsc_string_release(_tmp_0);
            (void)printf("arcs1=%u\n", (unsigned)tsc_debug_live_arcs());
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
