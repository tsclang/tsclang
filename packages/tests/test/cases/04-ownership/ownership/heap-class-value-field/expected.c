#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Part;
typedef struct { Part p; } Machine;

static Part Part_new(String n) {
    Part self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Part_free(Part *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static Machine Machine_new(void) {
    Machine self = {0};
    String _arg_0 = tsc_string_concat(STR_LIT("bolt"), STR_LIT("!"));
    { Part _tsc_tmp = Part_new(_arg_0); Part_free(&self.p); self.p = _tsc_tmp; }
    tsc_string_release(_arg_0);
    return self;
}

static void Machine_free(Machine *self) {
    if (!self) return;
    Part_free(&self->p);
}

void probe(void) {
    Machine *_heap_1 = (Machine *)tsc_malloc(sizeof(Machine));
    *_heap_1 = Machine_new();
    Machine *m = _heap_1;
    tsc_out_string(m->p.name);
    tsc_out_ch('\n');
    if (m != NULL) { Machine_free(m); tsc_free(m); }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
