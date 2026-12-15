#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Item;

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void make(void) {
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    Item *_heap_1 = (Item *)tsc_malloc(sizeof(Item));
    *_heap_1 = Item_new(_arg_0);
    Item *it = _heap_1;
    tsc_string_release(_arg_0);
    tsc_out_string(it->name);
    tsc_out_ch('\n');
    if (it != NULL) { Item_free(it); tsc_free(it); }
}

void _tsc_main(void) {
    make();
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
