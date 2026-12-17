#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String name; } Node;

static Node Node_new(String n) {
    Node self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static String Node_describe(const Node *self) {
    tsc_string_retain(self->name);
    return self->name;
}

static String Node_greet(const Node *self, String other) {
    String _tsc_cat_0 = tsc_string_concat(self->name, STR_LIT("+"));
    String _ret_1 = tsc_string_concat(_tsc_cat_0, other);
    tsc_string_release(_tsc_cat_0);
    return _ret_1;
}

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    Node *a = tsc_arc_alloc(sizeof(Node));
    *a = Node_new(STR_LIT("a"));
    a->_refcount = 1;
    Node *b = tsc_arc_retain(a);
    tsc_out_string(Node_describe(a));
    tsc_out_ch('\n');
    tsc_out_string(Node_greet(b, STR_LIT("x")));
    tsc_out_ch('\n');
    tsc_out_string(Node_describe(a));
    tsc_out_ch('\n');
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_arcs());
    tsc_arc_release(b);
    Node_free(a); tsc_arc_release(a);
    return 0;
}

