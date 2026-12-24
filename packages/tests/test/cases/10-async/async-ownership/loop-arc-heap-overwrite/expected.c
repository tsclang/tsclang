#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t _refcount; int32_t _weakcount; String tag; } Node;
typedef struct { String tag; } HNode;

typedef struct {
    int32_t _state; int _result; bool _done;
    Node * a;
    HNode * h;
} churn_state;
static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static void HNode_free(HNode *self) {
    if (!self) return;
    tsc_string_release(self->tag);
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
            if (self->a != NULL) {
                Node_free(self->a);
                tsc_arc_release(self->a);
            }
            self->a = tsc_arc_alloc(sizeof(Node));
            self->a->tag = STR_LIT("n");
            HNode *_heap_0 = (HNode *)tsc_malloc(sizeof(HNode));
            *_heap_0 = (HNode){ .tag = STR_LIT("h") };
            if (self->h != NULL) { HNode_free(self->h); tsc_free(self->h); }
            self->h = _heap_0;
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            goto _cleanup;
        _cleanup:
            if (self->a != NULL) {
                Node_free(self->a);
                tsc_arc_release(self->a);
            }
            if (self->h != NULL) {
                HNode_free(self->h); tsc_free(self->h);
            }
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; churn_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("before s=%u arcs=%u heap=%u\n", (unsigned)tsc_debug_live_strings(), (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_heap());
            self->_await_0 = (churn_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            churn_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            (void)printf("after s=%u arcs=%u heap=%u\n", (unsigned)tsc_debug_live_strings(), (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_heap());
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
