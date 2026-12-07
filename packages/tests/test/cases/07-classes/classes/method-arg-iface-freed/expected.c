#include "runtime.h"

typedef struct { String name; } Item;
typedef struct { void (*take)(void *self, Item); } Sink_vtable;
typedef struct { void *self; const Sink_vtable *vtable; } Sink;

typedef struct { int _dummy; } Impl;

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Impl_take(void *_self, Item it) {
    Impl *self = (Impl *)_self;
    (void)self;
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

static const Sink_vtable Impl_Sink_vtable = { .take = Impl_take };

void _tsc_main(void) {
    Impl _impl_0 = {0};
    Sink s = { .self = &_impl_0, .vtable = &Impl_Sink_vtable };
    Item a = Item_new(STR_LIT("x"));
    s.vtable->take(s.self, a);
    a = (Item){0};
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    Item_free(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
