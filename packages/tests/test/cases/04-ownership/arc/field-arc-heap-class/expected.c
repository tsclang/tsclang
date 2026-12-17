#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t _refcount; int32_t _weakcount; String s; } Inner;
typedef struct { Inner *inner; } Node;

static Inner Inner_new(String s) {
    Inner self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.s); self.s = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->s);
}

static Node Node_new(void) {
    Node self = {0};
    { Inner *_tsc_arc_0 = tsc_arc_alloc(sizeof(Inner));
      *_tsc_arc_0 = Inner_new(STR_LIT("world"));
      _tsc_arc_0->_refcount = 1;
      if (self.inner != NULL) { Inner_free(self.inner); tsc_arc_release(self.inner); };
      self.inner = _tsc_arc_0; }
    return self;
}

static void Node_free(Node *self) {
    if (!self) return;
    if (self->inner != NULL) { Inner_free(self->inner); tsc_arc_release(self->inner); }
}

void probe(void) {
    Node *_heap_1 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_1 = Node_new();
    Node *n = _heap_1;
    tsc_out_string(n->inner->s);
    tsc_out_ch('\n');
    if (n != NULL) { Node_free(n); tsc_free(n); }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
