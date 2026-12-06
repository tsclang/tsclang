#include "runtime.h"
#include <stdlib.h>

typedef struct Item Item;
struct Item { String name; Item *next; };

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
    if (self->next != NULL) { Item_free(self->next); tsc_free(self->next); }
}

void work(void) {
    Item a = { .name = STR_LIT("i"), .next = NULL };
    { String _tsc_tmp = STR_LIT("outer"); tsc_string_retain(_tsc_tmp); tsc_string_release(a.name); a.name = _tsc_tmp; }
    Item *_heap_0 = (Item *)tsc_malloc(sizeof(Item));
    *_heap_0 = (Item){ .name = STR_LIT("i"), .next = NULL };
    if (a.next != NULL) { Item_free(a.next); tsc_free(a.next); }
    a.next = _heap_0;
    { String _tsc_tmp = STR_LIT("inner"); tsc_string_retain(_tsc_tmp); tsc_string_release(a.next->name); a.next->name = _tsc_tmp; }
    Item_free(&a);
}

void _tsc_main(void) {
    work();
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
