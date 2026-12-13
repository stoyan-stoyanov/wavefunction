import Foundation

@main struct Sidebar {
    static func main() throws {
        // The Mac can archive a helper while its parent and siblings are still working.
        let data = Data(#"""
        {"chats":[
          {"id":"nested","title":"Notes","parent_thread_id":"done"},
          {"id":"done","title":"Research","parent_thread_id":"main","archived":1},
          {"id":"live","title":"Review","parent_thread_id":"main","status":"running"},
          {"id":"main","title":"Parent","status":"running"}
        ]}
        """#.utf8)
        let page = try JSONDecoder().decode(Listing.self, from: data)
        let project = Listing.group([page])[0]
        let normal = project.sidebar(viewing: "main", filter: "")
        precondition(Set(normal.active.map(\.id)) == ["main", "live"])
        precondition(Set(normal.archived.map(\.id)) == ["main", "done", "nested"])
        let search = project.sidebar(viewing: nil, filter: "Notes")
        precondition(search.active.isEmpty)
        precondition(Set(search.archived.map(\.id)) == ["main", "done", "nested"])
        let reading = project.sidebar(viewing: "done", filter: "")
        precondition(Set(reading.active.map(\.id)) == ["main", "live", "done"])
    }
}
