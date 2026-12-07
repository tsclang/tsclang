#include "runtime.h"

typedef struct { String name; } Item;
typedef struct { int32_t n; } Box;

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static Box Box_new(int32_t v) {
    Box self = {0};
    self.n = v;
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Box_take(const Box *self, Item it) {
    (void)self;
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

void _tsc_main(void) {
    Box box = Box_new(1);
    Item b = Item_new(STR_LIT("q"));
    Box_take(&box, b);
    b = (Item){0};
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    Item_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
