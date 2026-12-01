#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String name; } Node;

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    Node *n = tsc_arc_alloc(sizeof(Node));
    { String _tsc_tmp = STR_LIT("test"); tsc_string_retain(_tsc_tmp); tsc_string_release(n->name); n->name = _tsc_tmp; }
    Node *w = tsc_weak_create(n);
    Node *strong = tsc_weak_upgrade(w);
    if (strong != NULL) {
        tsc_out_string(strong->name);
        tsc_out_ch('\n');
        tsc_arc_release(strong);
    } else {
        tsc_out_str("none\n");
    }
    tsc_weak_release(w);
    Node_free(n); tsc_arc_release(n);
    return 0;
}
